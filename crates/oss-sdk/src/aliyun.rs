use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::Instant;

use chrono::Utc;
use futures_util::TryStreamExt;
use reqwest::{Body, Client, Method};
use url::Url;

use crate::crc64::md5_base64;
use crate::driver::{BoxFuture, DownloadResponse, PutResult, StorageDriver};
use crate::error::{SdkError, SdkResult, extract_xml_error_endpoint};
use crate::http_client::build_http_client;
use crate::model::{
    AccountProfile, BucketAcl, BucketEncryption, BucketInfo, BucketReferer, BucketStat, BucketTag,
    CnameInfo, ConnectionReport, CorsRule, CreateBucketRequest, DirectoryStats, DriverCapabilities,
    LifecycleRule, ListObjectsPage, ListObjectsParams, MetaQueryStatus, MultipartUploadItem,
    ObjectHead, PresignOptions,
};
use crate::s3::{extract_head_metadata, header_str};
use crate::signer::{
    encode_component, encode_uri_path,
    oss_v4::{OssV4SignParams, presign_oss_v4_url, resolve_oss_target, sign_oss_v4_headers},
};
use crate::sts::{peek_cached_sts, resolve_assumed_credentials};
use crate::xml;

/// Native Aliyun OSS REST API driver powered by `OSS4-HMAC-SHA256`.
#[derive(Debug, Clone)]
pub struct AliyunOssDriver {
    profile: AccountProfile,
    endpoint: Url,
    signing_region: String,
    client: Client,
    bucket_routes: Arc<RwLock<HashMap<String, (Url, String)>>>,
}

impl AliyunOssDriver {
    /// Creates a new Aliyun OSS V4 driver from an account profile and optional global proxy URL.
    pub fn new(profile: AccountProfile, global_proxy: Option<&str>) -> SdkResult<Self> {
        let endpoint = profile.resolved_endpoint()?;
        let signing_region = profile.aliyun_signing_region();
        let effective_proxy = profile.proxy_url.as_deref().or(global_proxy);
        let client = build_http_client(effective_proxy)?;
        let mut initial_routes = HashMap::new();
        if profile.endpoint.is_none() {
            for scoped in profile.effective_scoped_buckets() {
                if let Some(region) = scoped.region.as_deref()
                    && let Some(route) =
                        parse_aliyun_route(region, Some(&scoped.bucket), endpoint.scheme())
                {
                    initial_routes.insert(scoped.bucket, route);
                }
            }
        }
        Ok(Self {
            profile,
            endpoint,
            signing_region,
            client,
            bucket_routes: Arc::new(RwLock::new(initial_routes)),
        })
    }

    fn resolve_route_for_bucket(&self, bucket: Option<&str>) -> (Url, String) {
        if let Some(b) = bucket
            && let Ok(guard) = self.bucket_routes.read()
            && let Some(route) = guard.get(b)
        {
            return route.clone();
        }
        (self.endpoint.clone(), self.signing_region.clone())
    }

    fn remember_bucket_route(&self, bucket: &str, region_or_endpoint: &str, force: bool) {
        if !force && self.profile.endpoint.is_some() {
            return;
        }
        if let Some(route) =
            parse_aliyun_route(region_or_endpoint, Some(bucket), self.endpoint.scheme())
            && let Ok(mut guard) = self.bucket_routes.write()
        {
            guard.insert(bucket.to_string(), route);
        }
    }

    async fn send_once(&self, req: SendOnceReq<'_>) -> SdkResult<reqwest::Response> {
        let target = resolve_oss_target(req.endpoint, req.bucket, req.key, None, req.query)?;
        let (ak, sk, sts) = resolve_assumed_credentials(&self.client, &self.profile).await?;
        let headers = sign_oss_v4_headers(OssV4SignParams {
            method: req.method,
            target: &target,
            query: req.query,
            extra_headers: req.extra_headers,
            access_key: &ak,
            secret_key: &sk,
            session_token: sts.as_deref(),
            region: req.signing_region,
            now: Utc::now(),
        })?;

        let mut builder = self
            .client
            .request(req.method.clone(), target.url)
            .headers(headers);
        if let Some(b) = req.body {
            builder = builder.body(b);
        }

        let resp = builder.send().await?;
        let status = resp.status();
        if !status.is_success() {
            let req_id = header_str(resp.headers(), "x-oss-request-id");
            let text = resp.text().await.unwrap_or_default();
            if let Some(b) = req.bucket
                && matches!(status.as_u16(), 301 | 403)
                && let Some(redirect_ep) = extract_xml_error_endpoint(&text)
            {
                self.remember_bucket_route(b, &redirect_ep, self.profile.endpoint.is_none());
            }
            return Err(SdkError::from_http_response(status.as_u16(), &text, req_id));
        }
        Ok(resp)
    }

    async fn send_signed(
        &self,
        method: Method,
        bucket: Option<&str>,
        key: Option<&str>,
        query: &[(String, String)],
        extra_headers: &[(&str, &str)],
        body: Option<Body>,
    ) -> SdkResult<reqwest::Response> {
        let can_retry = body.is_none();
        let (ep1, reg1) = self.resolve_route_for_bucket(bucket);
        match self
            .send_once(SendOnceReq {
                method: &method,
                endpoint: &ep1,
                signing_region: &reg1,
                bucket,
                key,
                query,
                extra_headers,
                body,
            })
            .await
        {
            Ok(r) => Ok(r),
            Err(err) if can_retry => {
                let (ep2, reg2) = self.resolve_route_for_bucket(bucket);
                if ep2 != ep1 || reg2 != reg1 {
                    self.send_once(SendOnceReq {
                        method: &method,
                        endpoint: &ep2,
                        signing_region: &reg2,
                        bucket,
                        key,
                        query,
                        extra_headers,
                        body: None,
                    })
                    .await
                } else {
                    Err(err)
                }
            }
            Err(err) => Err(err),
        }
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
        let len_str = xml_bytes.len().to_string();
        let md5_str = md5_base64(&xml_bytes);
        let mut all_headers: Vec<(&str, &str)> = Vec::with_capacity(extra_headers.len() + 3);
        all_headers.extend_from_slice(extra_headers);
        all_headers.push(("content-length", &len_str));
        all_headers.push(("content-type", "application/xml"));
        all_headers.push(("content-md5", &md5_str));

        let (ep1, reg1) = self.resolve_route_for_bucket(bucket);
        match self
            .send_once(SendOnceReq {
                method: &method,
                endpoint: &ep1,
                signing_region: &reg1,
                bucket,
                key,
                query,
                extra_headers: &all_headers,
                body: Some(Body::from(xml_bytes.clone())),
            })
            .await
        {
            Ok(r) => Ok(r),
            Err(err) => {
                let (ep2, reg2) = self.resolve_route_for_bucket(bucket);
                if ep2 != ep1 || reg2 != reg1 {
                    self.send_once(SendOnceReq {
                        method: &method,
                        endpoint: &ep2,
                        signing_region: &reg2,
                        bucket,
                        key,
                        query,
                        extra_headers: &all_headers,
                        body: Some(Body::from(xml_bytes)),
                    })
                    .await
                } else {
                    Err(err)
                }
            }
        }
    }
}

struct SendOnceReq<'a> {
    method: &'a Method,
    endpoint: &'a Url,
    signing_region: &'a str,
    bucket: Option<&'a str>,
    key: Option<&'a str>,
    query: &'a [(String, String)],
    extra_headers: &'a [(&'a str, &'a str)],
    body: Option<Body>,
}

fn parse_aliyun_route(raw: &str, bucket: Option<&str>, scheme: &str) -> Option<(Url, String)> {
    let trimmed = raw
        .trim()
        .strip_prefix("https://")
        .or_else(|| raw.trim().strip_prefix("http://"))
        .unwrap_or(raw.trim())
        .trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }

    let stripped_bucket = match bucket {
        Some(b) if !b.is_empty() => trimmed.strip_prefix(&format!("{b}.")).unwrap_or(trimmed),
        _ => trimmed,
    };

    if stripped_bucket.contains(':') {
        // Explicit host:port (for example custom mock server) — preserve host verbatim.
        let url = Url::parse(&format!("{scheme}://{stripped_bucket}")).ok()?;
        let label = stripped_bucket.split('.').next().unwrap_or("cn-hangzhou");
        let region = label.strip_prefix("oss-").unwrap_or(label).to_string();
        return Some((url, region));
    }

    let host_region = if stripped_bucket.contains('.') {
        let first = stripped_bucket.split('.').next()?;
        if first.starts_with("oss-") {
            first.to_string()
        } else {
            format!("oss-{first}")
        }
    } else if stripped_bucket.starts_with("oss-") {
        stripped_bucket.to_string()
    } else {
        format!("oss-{stripped_bucket}")
    };

    let signing_region = host_region
        .strip_prefix("oss-")
        .unwrap_or(&host_region)
        .to_string();

    let host = if stripped_bucket.contains('.') {
        stripped_bucket.to_string()
    } else {
        format!("{host_region}.aliyuncs.com")
    };

    let url = Url::parse(&format!("{scheme}://{host}")).ok()?;
    Some((url, signing_region))
}

impl StorageDriver for AliyunOssDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities {
            supports_bucket_stat: true,
            supports_bucket_info: true,
            supports_cname: true,
            supports_cors: true,
            supports_multipart_cleanup: true,
            supports_restore_archive: true,
            supports_crc64: true,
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
                    let scoped = self.profile.effective_scoped_buckets();
                    for entry in &scoped {
                        if let Some(r) = entry.region.as_deref() {
                            self.remember_bucket_route(&entry.bucket, r, false);
                        }
                        if self.get_bucket_info(&entry.bucket).await.is_ok() {
                            return Ok(ConnectionReport {
                                ok: true,
                                endpoint: self.endpoint.to_string(),
                                bucket_count: scoped.len(),
                                latency_ms: started.elapsed().as_millis() as u64,
                                capabilities: self.capabilities(),
                                message: Some(format!(
                                    "RAM sub-account verified against bucket `{}`",
                                    entry.bucket
                                )),
                            });
                        }
                        let prefix_probe = self
                            .list_objects(&ListObjectsParams {
                                bucket: entry.bucket.clone(),
                                prefix: entry.prefix.clone().unwrap_or_default(),
                                delimiter: Some("/".to_string()),
                                continuation_token: None,
                                max_keys: 1,
                            })
                            .await;
                        if prefix_probe.is_ok() {
                            let scope_label =
                                match entry.prefix.as_deref().filter(|p| !p.is_empty()) {
                                    Some(p) => format!("{}/{}", entry.bucket, p),
                                    None => entry.bucket.clone(),
                                };
                            return Ok(ConnectionReport {
                                ok: true,
                                endpoint: self.endpoint.to_string(),
                                bucket_count: scoped.len(),
                                latency_ms: started.elapsed().as_millis() as u64,
                                capabilities: self.capabilities(),
                                message: Some(format!(
                                    "RAM sub-account verified against scope `{scope_label}`"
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
            let resp = self
                .send_signed(Method::GET, None, None, &[], &[], None)
                .await?;
            let text = resp.text().await?;
            let buckets = xml::parse_list_buckets(&text)?;
            for b in &buckets {
                if let Some(hint) = b
                    .extranet_endpoint
                    .as_deref()
                    .or(b.location.as_deref())
                    .or(b.region.as_deref())
                {
                    self.remember_bucket_route(&b.name, hint, false);
                }
            }
            Ok(buckets)
        })
    }

    fn create_bucket(&self, req: &CreateBucketRequest) -> BoxFuture<'_, SdkResult<()>> {
        let req = req.clone();
        Box::pin(async move {
            if let Some(region) = req.region.as_deref().filter(|s| !s.is_empty()) {
                self.remember_bucket_route(&req.name, region, false);
            }
            let mut extra: Vec<(&str, &str)> = Vec::new();
            let acl_str;
            if let Some(acl) = &req.acl {
                acl_str = acl.as_header_value().to_string();
                extra.push(("x-oss-acl", &acl_str));
            }
            if let Some(xml_body) = xml::build_create_bucket_xml(
                req.region.as_deref(),
                req.storage_class.as_deref(),
                req.redundancy.as_deref(),
                true,
            )? {
                self.send_xml_request(
                    Method::PUT,
                    Some(&req.name),
                    None,
                    &[],
                    &extra,
                    xml_body.into_bytes(),
                )
                .await?;
            } else {
                self.send_signed(Method::PUT, Some(&req.name), None, &[], &extra, None)
                    .await?;
            }
            Ok(())
        })
    }

    fn delete_bucket(&self, bucket: &str) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            self.send_signed(Method::DELETE, Some(&bucket), None, &[], &[], None)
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

            let resp = self
                .send_signed(Method::GET, Some(&params.bucket), None, &query, &[], None)
                .await?;
            let text = resp.text().await?;
            xml::parse_list_objects(&text, &params.bucket, &params.prefix)
        })
    }

    fn head_object(&self, bucket: &str, key: &str) -> BoxFuture<'_, SdkResult<ObjectHead>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            let resp = self
                .send_signed(Method::HEAD, Some(&bucket), Some(&key), &[], &[], None)
                .await?;
            Ok(extract_head_metadata(&key, resp.headers(), true))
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
                    Some(body),
                )
                .await?;
            Ok(PutResult {
                etag: header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string()),
                crc64: header_str(resp.headers(), "x-oss-hash-crc64ecma"),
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
            let query = vec![("uploads".to_string(), String::new())];
            let resp = self
                .send_signed(
                    Method::POST,
                    Some(&bucket),
                    Some(&key),
                    &query,
                    &extra,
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
                    Some(body),
                )
                .await?;
            let etag = header_str(resp.headers(), "etag")
                .map(|s| s.trim_matches('"').to_string())
                .ok_or_else(|| {
                    SdkError::XmlParse("Missing ETag header in OSS uploadPart response".to_string())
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
            Ok(PutResult {
                etag: header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string()),
                crc64: header_str(resp.headers(), "x-oss-hash-crc64ecma"),
            })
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
            self.send_signed(Method::DELETE, Some(&bucket), Some(&key), &query, &[], None)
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
            let range_val = range_start.map(|pos| format!("bytes={pos}-"));
            let mut extra = Vec::new();
            if let Some(ref r) = range_val {
                extra.push(("range", r.as_str()));
            }
            let resp = self
                .send_signed(Method::GET, Some(&bucket), Some(&key), &[], &extra, None)
                .await?;
            let content_length = resp.content_length();
            let content_type = header_str(resp.headers(), "content-type");
            let etag = header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string());
            let crc64 = header_str(resp.headers(), "x-oss-hash-crc64ecma");
            let stream = Box::pin(resp.bytes_stream().map_err(std::io::Error::other));

            Ok(DownloadResponse {
                content_length,
                content_type,
                etag,
                crc64,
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
            let extra = [("x-oss-copy-source", copy_source.as_str())];
            self.send_signed(
                Method::PUT,
                Some(&dst_bucket),
                Some(&dst_key),
                &[],
                &extra,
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
            self.send_signed(Method::DELETE, Some(&bucket), Some(&key), &[], &[], None)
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
            let resp = self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await?;
            let text = resp.text().await?;
            xml::parse_list_multipart_uploads(&text)
        })
    }

    fn get_bucket_cors(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CorsRule>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("cors".to_string(), String::new())];
            match self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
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
                let _ = self
                    .send_signed(Method::DELETE, Some(&bucket), None, &query, &[], None)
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
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            let query = vec![("acl".to_string(), String::new())];
            let resp = self
                .send_signed(Method::GET, Some(&bucket), Some(&key), &query, &[], None)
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
        let bucket = bucket.to_string();
        let key = key.to_string();
        let acl_val = acl.as_header_value().to_string();
        Box::pin(async move {
            let query = vec![("acl".to_string(), String::new())];
            let extra = [("x-oss-object-acl", acl_val.as_str())];
            self.send_signed(Method::PUT, Some(&bucket), Some(&key), &query, &extra, None)
                .await?;
            Ok(())
        })
    }

    fn get_bucket_stat(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketStat>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("stat".to_string(), String::new())];
            let resp = self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await?;
            let text = resp.text().await?;
            Ok(Some(xml::parse_aliyun_bucket_stat(&text)?))
        })
    }

    fn get_bucket_info(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketInfo>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("bucketInfo".to_string(), String::new())];
            let resp = self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await?;
            let text = resp.text().await?;
            let mut info = xml::parse_aliyun_bucket_info(&text)?;
            if info.name.is_empty() {
                info.name = bucket;
            }
            Ok(Some(info))
        })
    }

    fn list_cnames(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CnameInfo>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("cname".to_string(), String::new())];
            let resp = self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await?;
            let text = resp.text().await?;
            xml::parse_aliyun_cnames(&text)
        })
    }

    fn get_bucket_referer(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketReferer>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("referer".to_string(), String::new())];
            let resp = self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await?;
            let text = resp.text().await?;
            Ok(Some(xml::parse_bucket_referer(&text)?))
        })
    }

    fn get_bucket_encryption(
        &self,
        bucket: &str,
    ) -> BoxFuture<'_, SdkResult<Option<BucketEncryption>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("encryption".to_string(), String::new())];
            match self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await
            {
                Ok(resp) => {
                    let text = resp.text().await?;
                    xml::parse_bucket_encryption(&text)
                }
                Err(SdkError::NotFound(_)) => Ok(None),
                Err(e) => Err(e),
            }
        })
    }

    fn get_bucket_lifecycle(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<LifecycleRule>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("lifecycle".to_string(), String::new())];
            match self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await
            {
                Ok(resp) => {
                    let text = resp.text().await?;
                    xml::parse_bucket_lifecycle(&text)
                }
                Err(SdkError::NotFound(_)) => Ok(Vec::new()),
                Err(e) => Err(e),
            }
        })
    }

    fn get_bucket_tags(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<BucketTag>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("tagging".to_string(), String::new())];
            match self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await
            {
                Ok(resp) => {
                    let text = resp.text().await?;
                    xml::parse_bucket_tags(&text)
                }
                Err(SdkError::NotFound(_)) => Ok(Vec::new()),
                Err(e) => Err(e),
            }
        })
    }

    fn get_meta_query_status(
        &self,
        bucket: &str,
    ) -> BoxFuture<'_, SdkResult<Option<MetaQueryStatus>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let query = vec![("metaQuery".to_string(), String::new())];
            match self
                .send_signed(Method::GET, Some(&bucket), None, &query, &[], None)
                .await
            {
                Ok(resp) => {
                    let text = resp.text().await?;
                    xml::parse_meta_query_status(&text)
                }
                Err(SdkError::NotFound(_)) => Ok(None),
                Err(e) => Err(e),
            }
        })
    }

    fn meta_query_directory_stats(
        &self,
        bucket: &str,
        prefix: &str,
    ) -> BoxFuture<'_, SdkResult<Option<DirectoryStats>>> {
        let bucket = bucket.to_string();
        let trimmed = prefix.trim_start_matches('/');
        let norm_prefix = if trimmed.is_empty() {
            String::new()
        } else if trimmed.ends_with('/') {
            trimmed.to_string()
        } else {
            format!("{trimmed}/")
        };
        Box::pin(async move {
            let body = xml::build_meta_query_dir_stats_xml(&norm_prefix)?;
            let query = vec![
                ("comp".to_string(), "query".to_string()),
                ("metaQuery".to_string(), String::new()),
            ];
            match self
                .send_xml_request(
                    Method::POST,
                    Some(&bucket),
                    None,
                    &query,
                    &[],
                    body.into_bytes(),
                )
                .await
            {
                Ok(resp) => {
                    let text = resp.text().await?;
                    Ok(Some(xml::parse_meta_query_dir_stats(&text, &norm_prefix)?))
                }
                Err(SdkError::NotFound(_)) => Ok(None),
                Err(e) => Err(e),
            }
        })
    }

    fn presign_url(&self, opts: &PresignOptions) -> SdkResult<String> {
        let mut extra_query: Vec<(String, String)> = Vec::new();
        if let Some(disp) = opts
            .response_content_disposition
            .as_deref()
            .filter(|s| !s.is_empty())
        {
            extra_query.push(("response-content-disposition".to_string(), disp.to_string()));
        }

        // Handle Aliyun OSS native image process query (`x-oss-process=...` or style syntax) inside signature!
        let mut raw_suffix: Option<&str> = None;
        if let Some(style) = opts
            .image_style
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Some(val) = style.trim_start_matches('?').strip_prefix("x-oss-process=") {
                extra_query.push(("x-oss-process".to_string(), val.to_string()));
            } else {
                raw_suffix = Some(style);
            }
        }

        let domain = opts
            .custom_domain
            .as_deref()
            .or(self.profile.default_custom_domain.as_deref());

        let (route_endpoint, route_region) = self.resolve_route_for_bucket(Some(&opts.bucket));
        let cached_sts = peek_cached_sts(&self.profile);
        let (ak, sk, sts) = if let Some(c) = cached_sts.as_ref() {
            (
                c.access_key_id.as_str(),
                c.access_key_secret.as_str(),
                Some(c.security_token.as_str()),
            )
        } else {
            (
                self.profile.access_key.as_str(),
                self.profile.secret_key.as_str(),
                self.profile.session_token.as_deref(),
            )
        };

        let mut url = presign_oss_v4_url(
            &route_endpoint,
            &opts.bucket,
            &opts.key,
            &opts.method,
            ak,
            sk,
            sts,
            &route_region,
            opts.expires_secs,
            domain,
            &extra_query,
            Utc::now(),
        )?;

        if let Some(style) = raw_suffix {
            if let Some(q) = style.strip_prefix('?') {
                url.push('&');
                url.push_str(q);
            } else if style.starts_with('&') {
                url.push_str(style);
            }
        }
        Ok(url)
    }
}
