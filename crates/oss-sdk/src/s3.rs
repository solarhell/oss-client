use std::collections::BTreeMap;
use std::time::Instant;

use chrono::Utc;
use futures_util::TryStreamExt;
use reqwest::{Body, Client, Method, header::HeaderMap};
use url::Url;

use crate::crc64::{md5_base64, sha256_hex};
use crate::driver::{BoxFuture, DownloadResponse, PutResult, StorageDriver};
use crate::error::{SdkError, SdkResult};
use crate::http_client::build_http_client;
use crate::model::{
    AccountProfile, BucketAcl, BucketStat, CnameInfo, ConnectionReport, CorsRule,
    CreateBucketRequest, DriverCapabilities, ListObjectsPage, ListObjectsParams,
    MultipartUploadItem, ObjectHead, PresignOptions, ProviderKind,
};
use crate::r2_api::{DEFAULT_CF_API_BASE, fetch_r2_bucket_stat, fetch_r2_cnames};
use crate::signer::{
    encode_component, encode_uri_path,
    s3_v4::{S3SignParams, presign_s3_url, resolve_s3_target, sign_s3_headers},
};
use crate::xml;

/// Unified S3 SigV4 storage driver supporting R2, TOS, AWS S3, COS, Kodo, MinIO, and RustFS.
#[derive(Debug, Clone)]
pub struct S3V4Driver {
    profile: AccountProfile,
    endpoint: Url,
    region: String,
    client: Client,
}

impl S3V4Driver {
    /// Creates a new S3 SigV4 driver from an account profile and optional global proxy URL.
    pub fn new(profile: AccountProfile, global_proxy: Option<&str>) -> SdkResult<Self> {
        let endpoint = profile.resolved_endpoint()?;
        let region = profile.resolved_region();
        let effective_proxy = profile.proxy_url.as_deref().or(global_proxy);
        let client = build_http_client(effective_proxy)?;
        Ok(Self {
            profile,
            endpoint,
            region,
            client,
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn send_signed(
        &self,
        method: Method,
        bucket: Option<&str>,
        key: Option<&str>,
        query: &[(String, String)],
        extra_headers: &[(&str, &str)],
        payload_hash: &str,
        body: Option<Body>,
    ) -> SdkResult<reqwest::Response> {
        let target = resolve_s3_target(
            &self.endpoint,
            bucket,
            key,
            self.profile.force_path_style,
            query,
        )?;
        let headers = sign_s3_headers(S3SignParams {
            method: &method,
            target: &target,
            query,
            extra_headers,
            payload_sha256: payload_hash,
            access_key: &self.profile.access_key,
            secret_key: &self.profile.secret_key,
            session_token: self.profile.session_token.as_deref(),
            region: &self.region,
            now: Utc::now(),
        })?;

        let mut req = self.client.request(method, target.url).headers(headers);
        if let Some(b) = body {
            req = req.body(b);
        }

        let resp = req.send().await?;
        let status = resp.status();
        if !status.is_success() {
            let req_id = header_str(resp.headers(), "x-amz-request-id")
                .or_else(|| header_str(resp.headers(), "x-oss-request-id"));
            let text = resp.text().await.unwrap_or_default();
            return Err(SdkError::from_http_response(status.as_u16(), &text, req_id));
        }
        Ok(resp)
    }

    async fn send_xml_request(
        &self,
        method: Method,
        bucket: Option<&str>,
        key: Option<&str>,
        query: &[(String, String)],
        extra_headers: &[(&str, &str)],
        xml_bytes: Vec<u8>,
    ) -> SdkResult<reqwest::Response> {
        let hash = sha256_hex(&xml_bytes);
        let len_str = xml_bytes.len().to_string();
        let md5_str = md5_base64(&xml_bytes);
        let mut all_headers: Vec<(&str, &str)> = Vec::with_capacity(extra_headers.len() + 3);
        all_headers.extend_from_slice(extra_headers);
        all_headers.push(("content-length", &len_str));
        all_headers.push(("content-type", "application/xml"));
        all_headers.push(("content-md5", &md5_str));

        self.send_signed(
            method,
            bucket,
            key,
            query,
            &all_headers,
            &hash,
            Some(Body::from(xml_bytes)),
        )
        .await
    }
}

impl StorageDriver for S3V4Driver {
    fn capabilities(&self) -> DriverCapabilities {
        let has_r2_api = self.profile.provider == ProviderKind::CloudflareR2
            && self
                .profile
                .cf_api_token
                .as_deref()
                .is_some_and(|s| !s.trim().is_empty())
            && self.profile.resolved_r2_account_id().is_some();
        DriverCapabilities {
            supports_bucket_stat: has_r2_api,
            supports_bucket_info: false,
            supports_cname: has_r2_api,
            supports_cors: true,
            supports_multipart_cleanup: true,
            supports_restore_archive: true,
            supports_crc64: false,
        }
    }

    fn test_connection(&self) -> BoxFuture<'_, SdkResult<ConnectionReport>> {
        Box::pin(async move {
            let started = Instant::now();
            match self.list_buckets().await {
                Ok(buckets) => Ok(ConnectionReport {
                    ok: true,
                    endpoint: self.endpoint.to_string(),
                    bucket_count: buckets.len(),
                    latency_ms: started.elapsed().as_millis() as u64,
                    capabilities: self.capabilities(),
                    message: None,
                }),
                Err(SdkError::Permission(msg)) => {
                    // Single-bucket / prefix-scoped tokens may fail ListBuckets
                    // while succeeding on ListObjects if scoped_buckets / default_bucket is configured.
                    let scoped = self.profile.effective_scoped_buckets();
                    for entry in &scoped {
                        let res = self
                            .list_objects(&ListObjectsParams {
                                bucket: entry.bucket.clone(),
                                prefix: entry.prefix.clone().unwrap_or_default(),
                                delimiter: Some("/".to_string()),
                                continuation_token: None,
                                max_keys: 1,
                            })
                            .await;
                        if res.is_ok() {
                            return Ok(ConnectionReport {
                                ok: true,
                                endpoint: self.endpoint.to_string(),
                                bucket_count: scoped.len(),
                                latency_ms: started.elapsed().as_millis() as u64,
                                capabilities: self.capabilities(),
                                message: Some(format!(
                                    "Scoped credential verified against bucket `{}`",
                                    entry.bucket
                                )),
                            });
                        }
                    }
                    Err(SdkError::Permission(msg))
                }
                Err(e) => Err(e),
            }
        })
    }

    fn list_buckets(&self) -> BoxFuture<'_, SdkResult<Vec<crate::model::BucketSummary>>> {
        Box::pin(async move {
            let empty_hash = sha256_hex(b"");
            let resp = self
                .send_signed(Method::GET, None, None, &[], &[], &empty_hash, None)
                .await?;
            let text = resp.text().await?;
            xml::parse_list_buckets(&text)
        })
    }

    fn create_bucket(&self, req: &CreateBucketRequest) -> BoxFuture<'_, SdkResult<()>> {
        let req = req.clone();
        Box::pin(async move {
            let region = req.region.as_deref().unwrap_or(&self.region);
            let mut extra: Vec<(&str, &str)> = Vec::new();
            let acl_str;
            if let Some(acl) = &req.acl {
                acl_str = acl.as_header_value().to_string();
                extra.push(("x-amz-acl", &acl_str));
            }
            if let Some(xml_body) = xml::build_create_bucket_xml(Some(region), None, None, false)? {
                let bytes = xml_body.into_bytes();
                let hash = sha256_hex(&bytes);
                let len_str = bytes.len().to_string();
                extra.push(("content-length", &len_str));
                extra.push(("content-type", "application/xml"));
                self.send_signed(
                    Method::PUT,
                    Some(&req.name),
                    None,
                    &[],
                    &extra,
                    &hash,
                    Some(Body::from(bytes)),
                )
                .await?;
            } else {
                let hash = sha256_hex(b"");
                self.send_signed(Method::PUT, Some(&req.name), None, &[], &extra, &hash, None)
                    .await?;
            }
            Ok(())
        })
    }

    fn delete_bucket(&self, bucket: &str) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let hash = sha256_hex(b"");
            self.send_signed(Method::DELETE, Some(&bucket), None, &[], &[], &hash, None)
                .await?;
            Ok(())
        })
    }

    fn list_objects(
        &self,
        params: &ListObjectsParams,
    ) -> BoxFuture<'_, SdkResult<ListObjectsPage>> {
        let params = params.clone();
        Box::pin(async move {
            let mut query = vec![
                ("list-type".to_string(), "2".to_string()),
                (
                    "max-keys".to_string(),
                    params.max_keys.clamp(1, 1000).to_string(),
                ),
            ];
            if !params.prefix.is_empty() {
                query.push(("prefix".to_string(), params.prefix.clone()));
            }
            if let Some(delim) = params.delimiter.as_deref().filter(|s| !s.is_empty()) {
                query.push(("delimiter".to_string(), delim.to_string()));
            }
            if let Some(tok) = params
                .continuation_token
                .as_deref()
                .filter(|s| !s.is_empty())
            {
                query.push(("continuation-token".to_string(), tok.to_string()));
            }

            let hash = sha256_hex(b"");
            let resp = self
                .send_signed(
                    Method::GET,
                    Some(&params.bucket),
                    None,
                    &query,
                    &[],
                    &hash,
                    None,
                )
                .await?;
            let text = resp.text().await?;
            xml::parse_list_objects(&text, &params.bucket, &params.prefix)
        })
    }

    fn head_object(&self, bucket: &str, key: &str) -> BoxFuture<'_, SdkResult<ObjectHead>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            let hash = sha256_hex(b"");
            let resp = self
                .send_signed(
                    Method::HEAD,
                    Some(&bucket),
                    Some(&key),
                    &[],
                    &[],
                    &hash,
                    None,
                )
                .await?;
            Ok(extract_head_metadata(&key, resp.headers(), false))
        })
    }

    fn put_object_body(
        &self,
        bucket: &str,
        key: &str,
        body: Body,
        content_length: Option<u64>,
        content_type: Option<&str>,
    ) -> BoxFuture<'_, SdkResult<PutResult>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        let content_type = content_type.map(ToString::to_string);
        Box::pin(async move {
            let mut extra: Vec<(&str, &str)> = Vec::new();
            let len_str = content_length.map(|n| n.to_string());
            if let Some(ref s) = len_str {
                extra.push(("content-length", s.as_str()));
            }
            if let Some(ref ct) = content_type {
                extra.push(("content-type", ct.as_str()));
            }
            let resp = self
                .send_signed(
                    Method::PUT,
                    Some(&bucket),
                    Some(&key),
                    &[],
                    &extra,
                    "UNSIGNED-PAYLOAD",
                    Some(body),
                )
                .await?;
            Ok(PutResult {
                etag: header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string()),
                crc64: None,
            })
        })
    }

    fn initiate_multipart(
        &self,
        bucket: &str,
        key: &str,
        content_type: Option<&str>,
    ) -> BoxFuture<'_, SdkResult<String>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        let content_type = content_type.map(ToString::to_string);
        Box::pin(async move {
            let mut extra: Vec<(&str, &str)> = Vec::new();
            if let Some(ref ct) = content_type {
                extra.push(("content-type", ct.as_str()));
            }
            let hash = sha256_hex(b"");
            let query = vec![("uploads".to_string(), String::new())];
            let resp = self
                .send_signed(
                    Method::POST,
                    Some(&bucket),
                    Some(&key),
                    &query,
                    &extra,
                    &hash,
                    None,
                )
                .await?;
            let text = resp.text().await?;
            xml::parse_initiate_multipart(&text)
        })
    }

    fn upload_part(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
        part_number: u32,
        body: Body,
        content_length: u64,
    ) -> BoxFuture<'_, SdkResult<String>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        let upload_id = upload_id.to_string();
        Box::pin(async move {
            let query = vec![
                ("partNumber".to_string(), part_number.to_string()),
                ("uploadId".to_string(), upload_id),
            ];
            let len_str = content_length.to_string();
            let extra = [("content-length", len_str.as_str())];
            let resp = self
                .send_signed(
                    Method::PUT,
                    Some(&bucket),
                    Some(&key),
                    &query,
                    &extra,
                    "UNSIGNED-PAYLOAD",
                    Some(body),
                )
                .await?;
            let etag = header_str(resp.headers(), "etag")
                .map(|s| s.trim_matches('"').to_string())
                .ok_or_else(|| {
                    SdkError::XmlParse("Missing ETag header in S3 uploadPart response".to_string())
                })?;
            Ok(etag)
        })
    }

    fn complete_multipart(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
        parts: &[(u32, String)],
    ) -> BoxFuture<'_, SdkResult<PutResult>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        let upload_id = upload_id.to_string();
        let parts = parts.to_vec();
        Box::pin(async move {
            let xml_body = xml::build_complete_multipart_xml(&parts)?;
            let query = vec![("uploadId".to_string(), upload_id)];
            let resp = self
                .send_xml_request(
                    Method::POST,
                    Some(&bucket),
                    Some(&key),
                    &query,
                    &[],
                    xml_body.into_bytes(),
                )
                .await?;
            let etag = header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string());
            Ok(PutResult { etag, crc64: None })
        })
    }

    fn abort_multipart(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
    ) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        let upload_id = upload_id.to_string();
        Box::pin(async move {
            let query = vec![("uploadId".to_string(), upload_id)];
            let hash = sha256_hex(b"");
            self.send_signed(
                Method::DELETE,
                Some(&bucket),
                Some(&key),
                &query,
                &[],
                &hash,
                None,
            )
            .await?;
            Ok(())
        })
    }

    fn get_object_stream(
        &self,
        bucket: &str,
        key: &str,
        range_start: Option<u64>,
    ) -> BoxFuture<'_, SdkResult<DownloadResponse>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            let hash = sha256_hex(b"");
            let range_val = range_start.map(|pos| format!("bytes={pos}-"));
            let mut extra = Vec::new();
            if let Some(ref r) = range_val {
                extra.push(("range", r.as_str()));
            }
            let resp = self
                .send_signed(
                    Method::GET,
                    Some(&bucket),
                    Some(&key),
                    &[],
                    &extra,
                    &hash,
                    None,
                )
                .await?;

            let content_length = resp.content_length();
            let content_type = header_str(resp.headers(), "content-type");
            let etag = header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string());
            let stream = Box::pin(resp.bytes_stream().map_err(std::io::Error::other));

            Ok(DownloadResponse {
                content_length,
                content_type,
                etag,
                crc64: None,
                stream,
            })
        })
    }

    fn copy_object(
        &self,
        src_bucket: &str,
        src_key: &str,
        dst_bucket: &str,
        dst_key: &str,
    ) -> BoxFuture<'_, SdkResult<()>> {
        let src_bucket = src_bucket.to_string();
        let src_key = src_key.to_string();
        let dst_bucket = dst_bucket.to_string();
        let dst_key = dst_key.to_string();
        Box::pin(async move {
            let copy_source = format!(
                "/{}/{}",
                encode_component(&src_bucket),
                encode_uri_path(src_key.trim_start_matches('/'))
            );
            let hash = sha256_hex(b"");
            let extra = [("x-amz-copy-source", copy_source.as_str())];
            self.send_signed(
                Method::PUT,
                Some(&dst_bucket),
                Some(&dst_key),
                &[],
                &extra,
                &hash,
                None,
            )
            .await?;
            Ok(())
        })
    }

    fn delete_object(&self, bucket: &str, key: &str) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            let hash = sha256_hex(b"");
            self.send_signed(
                Method::DELETE,
                Some(&bucket),
                Some(&key),
                &[],
                &[],
                &hash,
                None,
            )
            .await?;
            Ok(())
        })
    }

    fn delete_objects(&self, bucket: &str, keys: &[String]) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        let keys = keys.to_vec();
        Box::pin(async move {
            if keys.is_empty() {
                return Ok(());
            }
            for chunk in keys.chunks(1000) {
                let xml_body = xml::build_delete_objects_xml(chunk)?;
                let query = vec![("delete".to_string(), String::new())];
                self.send_xml_request(
                    Method::POST,
                    Some(&bucket),
                    None,
                    &query,
                    &[],
                    xml_body.into_bytes(),
                )
                .await?;
            }
            Ok(())
        })
    }

    fn list_multipart_uploads(
        &self,
        bucket: &str,
    ) -> BoxFuture<'_, SdkResult<Vec<MultipartUploadItem>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("uploads".to_string(), String::new())];
            let hash = sha256_hex(b"");
            let resp = self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], &hash, None)
                .await?;
            let text = resp.text().await?;
            xml::parse_list_multipart_uploads(&text)
        })
    }

    fn get_bucket_cors(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CorsRule>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("cors".to_string(), String::new())];
            let hash = sha256_hex(b"");
            match self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], &hash, None)
                .await
            {
                Ok(resp) => {
                    let text = resp.text().await?;
                    xml::parse_cors_rules(&text)
                }
                Err(SdkError::NotFound(_)) => Ok(Vec::new()),
                Err(e) => Err(e),
            }
        })
    }

    fn put_bucket_cors(&self, bucket: &str, rules: &[CorsRule]) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        let rules = rules.to_vec();
        Box::pin(async move {
            if rules.is_empty() {
                let query = vec![("cors".to_string(), String::new())];
                let hash = sha256_hex(b"");
                let _ = self
                    .send_signed(
                        Method::DELETE,
                        Some(&bucket),
                        None,
                        &query,
                        &[],
                        &hash,
                        None,
                    )
                    .await;
                return Ok(());
            }
            let xml_body = xml::build_cors_rules_xml(&rules)?;
            let query = vec![("cors".to_string(), String::new())];
            self.send_xml_request(
                Method::PUT,
                Some(&bucket),
                None,
                &query,
                &[],
                xml_body.into_bytes(),
            )
            .await?;
            Ok(())
        })
    }

    fn restore_object(&self, bucket: &str, key: &str, days: u32) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            let xml_body = xml::build_restore_xml(days)?;
            let query = vec![("restore".to_string(), String::new())];
            self.send_xml_request(
                Method::POST,
                Some(&bucket),
                Some(&key),
                &query,
                &[],
                xml_body.into_bytes(),
            )
            .await?;
            Ok(())
        })
    }

    fn get_object_acl(
        &self,
        bucket: &str,
        key: &str,
    ) -> BoxFuture<'_, SdkResult<Option<BucketAcl>>> {
        if self.profile.provider == ProviderKind::CloudflareR2 {
            return Box::pin(async { Ok(None) });
        }
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            let query = vec![("acl".to_string(), String::new())];
            let hash = sha256_hex(b"");
            let resp = self
                .send_signed(
                    Method::GET,
                    Some(&bucket),
                    Some(&key),
                    &query,
                    &[],
                    &hash,
                    None,
                )
                .await?;
            let text = resp.text().await?;
            xml::parse_object_acl(&text)
        })
    }

    fn put_object_acl(
        &self,
        bucket: &str,
        key: &str,
        acl: &BucketAcl,
    ) -> BoxFuture<'_, SdkResult<()>> {
        if self.profile.provider == ProviderKind::CloudflareR2 {
            return Box::pin(async {
                Err(SdkError::InvalidConfig(
                    "PutObjectAcl is not supported by Cloudflare R2".to_string(),
                ))
            });
        }
        let bucket = bucket.to_string();
        let key = key.to_string();
        let acl_val = if *acl == BucketAcl::Default {
            "private".to_string()
        } else {
            acl.as_header_value().to_string()
        };
        Box::pin(async move {
            let query = vec![("acl".to_string(), String::new())];
            let hash = sha256_hex(b"");
            let extra = [("x-amz-acl", acl_val.as_str())];
            self.send_signed(
                Method::PUT,
                Some(&bucket),
                Some(&key),
                &query,
                &extra,
                &hash,
                None,
            )
            .await?;
            Ok(())
        })
    }

    fn presign_url(&self, opts: &PresignOptions) -> SdkResult<String> {
        let mut extra_query = Vec::new();
        if let Some(disp) = opts
            .response_content_disposition
            .as_deref()
            .filter(|s| !s.is_empty())
        {
            extra_query.push(("response-content-disposition".to_string(), disp.to_string()));
        }

        let domain = opts
            .custom_domain
            .as_deref()
            .or(self.profile.default_custom_domain.as_deref());

        let mut url = presign_s3_url(
            &self.endpoint,
            &opts.bucket,
            &opts.key,
            self.profile.force_path_style,
            &opts.method,
            &self.profile.access_key,
            &self.profile.secret_key,
            self.profile.session_token.as_deref(),
            &self.region,
            opts.expires_secs,
            domain,
            &extra_query,
            Utc::now(),
        )?;

        if let Some(style) = opts
            .image_style
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            // When user provides query-style suffix (like ?imageView2/...), adapt cleanly to signed query.
            if let Some(q) = style.strip_prefix('?') {
                url.push('&');
                url.push_str(q);
            } else if style.starts_with('&') {
                url.push_str(style);
            }
        }
        Ok(url)
    }

    fn get_bucket_stat(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketStat>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            if self.profile.provider == ProviderKind::CloudflareR2
                && let (Some(acc), Some(tok)) = (
                    self.profile.resolved_r2_account_id(),
                    self.profile
                        .cf_api_token
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty()),
                )
            {
                return fetch_r2_bucket_stat(&self.client, DEFAULT_CF_API_BASE, &acc, tok, &bucket)
                    .await;
            }
            Ok(None)
        })
    }

    fn list_cnames(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CnameInfo>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            if self.profile.provider == ProviderKind::CloudflareR2
                && let (Some(acc), Some(tok)) = (
                    self.profile.resolved_r2_account_id(),
                    self.profile
                        .cf_api_token
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty()),
                )
            {
                return fetch_r2_cnames(&self.client, DEFAULT_CF_API_BASE, &acc, tok, &bucket)
                    .await;
            }
            Ok(Vec::new())
        })
    }
}

pub(crate) fn header_str(headers: &HeaderMap, key: &str) -> Option<String> {
    headers
        .get(key)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
}

pub(crate) fn extract_head_metadata(key: &str, headers: &HeaderMap, is_aliyun: bool) -> ObjectHead {
    let content_length = header_str(headers, "content-length")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let content_type = header_str(headers, "content-type");
    let etag = header_str(headers, "etag").map(|s| s.trim_matches('"').to_string());
    let last_modified = header_str(headers, "last-modified");
    let storage_class = if is_aliyun {
        header_str(headers, "x-oss-storage-class")
    } else {
        header_str(headers, "x-amz-storage-class")
    };
    let crc64 = header_str(headers, "x-oss-hash-crc64ecma");
    let restore_status = if is_aliyun {
        header_str(headers, "x-oss-restore")
    } else {
        header_str(headers, "x-amz-restore")
    };

    let mut metadata = BTreeMap::new();
    let meta_prefix = if is_aliyun {
        "x-oss-meta-"
    } else {
        "x-amz-meta-"
    };
    for (k, v) in headers {
        let lower = k.as_str().to_ascii_lowercase();
        if let Some(name) = lower.strip_prefix(meta_prefix)
            && let Ok(val) = v.to_str()
        {
            metadata.insert(name.to_string(), val.to_string());
        }
    }

    ObjectHead {
        key: key.to_string(),
        content_length,
        content_type,
        etag,
        last_modified,
        storage_class,
        crc64,
        restore_status,
        acl: None,
        metadata,
    }
}
