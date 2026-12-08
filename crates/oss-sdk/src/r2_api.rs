use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Instant;

use bytes::Bytes;
use futures_util::TryStreamExt;
use reqwest::{Body, Client, Method};
use serde_json::Value;

use crate::driver::{BoxFuture, DownloadResponse, PutResult, StorageDriver};
use crate::error::{SdkError, SdkResult};
use crate::http_client::{build_http_client, parse_timestamp_ms};
use crate::model::{
    AccountProfile, BucketStat, BucketSummary, CnameInfo, ConnectionReport, CorsRule,
    CreateBucketRequest, DriverCapabilities, ListObjectsPage, ListObjectsParams,
    MultipartUploadItem, ObjectHead, ObjectItem, PresignOptions,
};
use crate::s3::header_str;
use crate::signer::{encode_component, encode_uri_path};

pub const DEFAULT_CF_API_BASE: &str = "https://api.cloudflare.com/client/v4";

/// Locates the Cloudflare `cf` CLI binary (`--profile` OAuth support) if installed locally.
pub fn find_cf_binary() -> Option<PathBuf> {
    let mut candidates = vec![PathBuf::from("/opt/homebrew/bin/cf")];
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            candidates.push(dir.join("cf"));
        }
    }
    candidates.into_iter().find(|cand| cand.is_file())
}

/// Cloudflare R2 driver supporting Cloudflare v4 REST API Tokens (`cf_api_token`)
/// and local `cf` CLI OAuth profiles (`cf_profile`), requiring zero S3 AK/SK.
#[derive(Debug, Clone)]
pub struct CloudflareR2ApiDriver {
    profile: AccountProfile,
    base_url: String,
    account_id: Option<String>,
    api_token: Option<String>,
    cf_profile: Option<String>,
    client: Client,
}

impl CloudflareR2ApiDriver {
    /// Creates a new Cloudflare R2 REST / CLI driver targeting `https://api.cloudflare.com/client/v4`.
    pub fn new(profile: AccountProfile, global_proxy: Option<&str>) -> SdkResult<Self> {
        Self::new_with_base_url(profile, global_proxy, DEFAULT_CF_API_BASE)
    }

    /// Creates a new Cloudflare R2 REST driver against a custom API base URL (used in tests).
    pub fn new_with_base_url(
        profile: AccountProfile,
        global_proxy: Option<&str>,
        base_url: &str,
    ) -> SdkResult<Self> {
        let effective_proxy = profile.proxy_url.as_deref().or(global_proxy);
        let client = build_http_client(effective_proxy)?;
        let account_id = profile.resolved_r2_account_id();
        let api_token = profile
            .cf_api_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let cf_profile = profile
            .cf_profile
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        if api_token.is_none() && cf_profile.is_none() {
            return Err(SdkError::InvalidConfig(
                "Cloudflare R2 API driver requires either `cf_api_token` or `cf_profile`"
                    .to_string(),
            ));
        }
        if api_token.is_some() && account_id.is_none() {
            return Err(SdkError::InvalidConfig(
                "Cloudflare Account ID is required with Cloudflare API Token".to_string(),
            ));
        }

        Ok(Self {
            profile,
            base_url: base_url.trim_end_matches('/').to_string(),
            account_id,
            api_token,
            cf_profile,
            client,
        })
    }

    fn require_account_and_token(&self) -> SdkResult<(&str, &str)> {
        let acc = self.account_id.as_deref().ok_or_else(|| {
            SdkError::InvalidConfig("Cloudflare Account ID is required".to_string())
        })?;
        let tok = self.api_token.as_deref().ok_or_else(|| {
            SdkError::InvalidConfig("Cloudflare API Token is required".to_string())
        })?;
        Ok((acc, tok))
    }

    async fn api_json(&self, method: Method, path: &str, body: Option<Value>) -> SdkResult<Value> {
        let (_, token) = self.require_account_and_token()?;
        let url = format!("{}{}", self.base_url, path);
        let mut req = self.client.request(method, &url).bearer_auth(token);
        if let Some(b) = body {
            let payload = serde_json::to_vec(&b)
                .map_err(|e| SdkError::InvalidConfig(format!("Serialize JSON: {e}")))?;
            req = req.header("content-type", "application/json").body(payload);
        }
        let resp = req.send().await?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(parse_cf_error(status.as_u16(), &text));
        }
        let parsed: Value = serde_json::from_str(&text)
            .map_err(|e| SdkError::XmlParse(format!("Invalid Cloudflare JSON: {e}")))?;
        if parsed.get("success").and_then(Value::as_bool) == Some(false) {
            return Err(parse_cf_error(status.as_u16(), &text));
        }
        Ok(parsed)
    }

    async fn run_cf_json(&self, args: &[String]) -> SdkResult<Value> {
        let raw = self.run_cf_raw(args).await?;
        extract_json_from_cli_output(&raw)
    }

    async fn run_cf_raw(&self, args: &[String]) -> SdkResult<Vec<u8>> {
        let cf_bin = find_cf_binary().ok_or_else(|| {
            SdkError::InvalidConfig("Cloudflare `cf` CLI binary not found on PATH".to_string())
        })?;
        let profile = self
            .cf_profile
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or("default");

        let mut cmd = tokio::process::Command::new(cf_bin);
        if profile != "default" {
            cmd.arg("--profile").arg(profile);
        }
        cmd.arg("-q");
        if let Some(acc) = self.account_id.as_deref().filter(|s| !s.is_empty()) {
            cmd.env("CLOUDFLARE_ACCOUNT_ID", acc);
        }
        cmd.args(args);

        let output = cmd.output().await?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let detail = if !stderr.is_empty() { stderr } else { stdout };
            if detail.to_ascii_lowercase().contains("not logged in")
                || detail.to_ascii_lowercase().contains("not authenticated")
                || detail.to_ascii_lowercase().contains("unauthorized")
            {
                return Err(SdkError::Auth(detail));
            }
            if detail.contains("403") || detail.to_ascii_lowercase().contains("forbidden") {
                return Err(SdkError::Permission(detail));
            }
            return Err(SdkError::InvalidConfig(format!(
                "`cf` CLI command failed: {detail}"
            )));
        }
        Ok(output.stdout)
    }
}

/// Fetches custom domains (`custom` + `r2.dev` managed) for an R2 bucket using Cloudflare v4 API.
pub async fn fetch_r2_cnames(
    client: &Client,
    base_url: &str,
    account_id: &str,
    api_token: &str,
    bucket: &str,
) -> SdkResult<Vec<CnameInfo>> {
    let base = base_url.trim_end_matches('/');
    let enc_acc = encode_component(account_id);
    let enc_bkt = encode_component(bucket);
    let mut cnames = Vec::new();

    let custom_url = format!("{base}/accounts/{enc_acc}/r2/buckets/{enc_bkt}/domains/custom");
    if let Ok(resp) = client.get(&custom_url).bearer_auth(api_token).send().await
        && resp.status().is_success()
        && let Ok(bytes) = resp.bytes().await
        && let Ok(val) = serde_json::from_slice::<Value>(&bytes)
        && let Some(domains) = val
            .get("result")
            .and_then(|r| r.get("domains"))
            .and_then(Value::as_array)
    {
        for d in domains {
            let domain = d
                .get("domain")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if domain.is_empty() {
                continue;
            }
            let enabled = d.get("enabled").and_then(Value::as_bool).unwrap_or(true);
            let status_str = d
                .get("status")
                .and_then(|s| s.get("ownership"))
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| {
                    if enabled {
                        "Enabled".to_string()
                    } else {
                        "Disabled".to_string()
                    }
                });
            cnames.push(CnameInfo {
                domain,
                status: status_str,
                last_modified: None,
                certificate_status: d
                    .get("status")
                    .and_then(|s| s.get("ssl"))
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
            });
        }
    }

    let managed_url = format!("{base}/accounts/{enc_acc}/r2/buckets/{enc_bkt}/domains/managed");
    if let Ok(resp) = client.get(&managed_url).bearer_auth(api_token).send().await
        && resp.status().is_success()
        && let Ok(bytes) = resp.bytes().await
        && let Ok(val) = serde_json::from_slice::<Value>(&bytes)
        && let Some(res) = val.get("result")
        && res.get("enabled").and_then(Value::as_bool) == Some(true)
        && let Some(domain) = res
            .get("domain")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
    {
        cnames.push(CnameInfo {
            domain: domain.to_string(),
            status: "r2.dev".to_string(),
            last_modified: None,
            certificate_status: Some("active".to_string()),
        });
    }

    Ok(cnames)
}

/// Fetches bucket usage stats (`payloadSize` + `objectCount`) via Cloudflare v4 REST API.
pub async fn fetch_r2_bucket_stat(
    client: &Client,
    base_url: &str,
    account_id: &str,
    api_token: &str,
    bucket: &str,
) -> SdkResult<Option<BucketStat>> {
    let base = base_url.trim_end_matches('/');
    let enc_acc = encode_component(account_id);
    let enc_bkt = encode_component(bucket);
    let url = format!("{base}/accounts/{enc_acc}/r2/buckets/{enc_bkt}/usage");
    let resp = client.get(&url).bearer_auth(api_token).send().await?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| SdkError::XmlParse(e.to_string()))?;
    let val: Value =
        serde_json::from_slice(&bytes).map_err(|e| SdkError::XmlParse(e.to_string()))?;
    let Some(res) = val.get("result") else {
        return Ok(None);
    };
    let payload_bytes = value_to_u64(res.get("payloadSize"));
    let obj_count = value_to_u64(res.get("objectCount"));
    Ok(Some(BucketStat {
        storage_bytes: payload_bytes,
        object_count: obj_count,
        ..Default::default()
    }))
}

impl StorageDriver for CloudflareR2ApiDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities {
            supports_bucket_stat: self.api_token.is_some(),
            supports_bucket_info: false,
            supports_cname: true,
            supports_cors: self.api_token.is_some(),
            supports_multipart_cleanup: false,
            supports_restore_archive: false,
            supports_crc64: false,
        }
    }

    fn test_connection(&self) -> BoxFuture<'_, SdkResult<ConnectionReport>> {
        Box::pin(async move {
            let started = Instant::now();
            match self.list_buckets().await {
                Ok(buckets) => Ok(ConnectionReport {
                    ok: true,
                    endpoint: if self.api_token.is_some() {
                        self.base_url.clone()
                    } else {
                        format!("cf://{}", self.cf_profile.as_deref().unwrap_or("default"))
                    },
                    bucket_count: buckets.len(),
                    latency_ms: started.elapsed().as_millis() as u64,
                    capabilities: self.capabilities(),
                    message: None,
                }),
                Err(SdkError::Permission(msg)) => {
                    let scoped = self.profile.effective_scoped_buckets();
                    for entry in &scoped {
                        let probe = self
                            .list_objects(&ListObjectsParams {
                                bucket: entry.bucket.clone(),
                                prefix: entry.prefix.clone().unwrap_or_default(),
                                delimiter: Some("/".to_string()),
                                continuation_token: None,
                                max_keys: 1,
                            })
                            .await;
                        if probe.is_ok() {
                            return Ok(ConnectionReport {
                                ok: true,
                                endpoint: self.base_url.clone(),
                                bucket_count: scoped.len(),
                                latency_ms: started.elapsed().as_millis() as u64,
                                capabilities: self.capabilities(),
                                message: Some(format!(
                                    "Scoped R2 token verified against bucket `{}`",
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

    fn list_buckets(&self) -> BoxFuture<'_, SdkResult<Vec<BucketSummary>>> {
        Box::pin(async move {
            let val = if self.api_token.is_some() {
                let (acc, _) = self.require_account_and_token()?;
                let path = format!(
                    "/accounts/{}/r2/buckets?per_page=1000",
                    encode_component(acc)
                );
                self.api_json(Method::GET, &path, None).await?
            } else {
                self.run_cf_json(&["r2".to_string(), "buckets".to_string(), "list".to_string()])
                    .await?
            };
            Ok(parse_r2_buckets_value(&val))
        })
    }

    fn create_bucket(&self, req: &CreateBucketRequest) -> BoxFuture<'_, SdkResult<()>> {
        let req = req.clone();
        Box::pin(async move {
            if self.api_token.is_some() {
                let (acc, _) = self.require_account_and_token()?;
                let mut body = serde_json::json!({ "name": req.name });
                if let Some(reg) = req
                    .region
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != "auto")
                {
                    body["locationHint"] = Value::String(reg.to_string());
                }
                let path = format!("/accounts/{}/r2/buckets", encode_component(acc));
                self.api_json(Method::POST, &path, Some(body)).await?;
            } else {
                let mut args = vec![
                    "r2".to_string(),
                    "buckets".to_string(),
                    "create".to_string(),
                    "--name".to_string(),
                    req.name,
                ];
                if let Some(reg) = req
                    .region
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != "auto")
                {
                    args.push("--location-hint".to_string());
                    args.push(reg.to_string());
                }
                self.run_cf_raw(&args).await?;
            }
            Ok(())
        })
    }

    fn delete_bucket(&self, bucket: &str) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            if self.api_token.is_some() {
                let (acc, _) = self.require_account_and_token()?;
                let path = format!(
                    "/accounts/{}/r2/buckets/{}",
                    encode_component(acc),
                    encode_component(&bucket)
                );
                self.api_json(Method::DELETE, &path, None).await?;
            } else {
                self.run_cf_raw(&[
                    "r2".to_string(),
                    "buckets".to_string(),
                    "delete".to_string(),
                    bucket,
                ])
                .await?;
            }
            Ok(())
        })
    }

    fn list_objects(
        &self,
        params: &ListObjectsParams,
    ) -> BoxFuture<'_, SdkResult<ListObjectsPage>> {
        let params = params.clone();
        Box::pin(async move {
            let val = if self.api_token.is_some() {
                let (acc, _) = self.require_account_and_token()?;
                let mut qs = vec![format!("per_page={}", params.max_keys.clamp(1, 1000))];
                if !params.prefix.is_empty() {
                    qs.push(format!("prefix={}", encode_component(&params.prefix)));
                }
                if let Some(delim) = params.delimiter.as_deref().filter(|s| !s.is_empty()) {
                    qs.push(format!("delimiter={}", encode_component(delim)));
                }
                if let Some(cursor) = params
                    .continuation_token
                    .as_deref()
                    .filter(|s| !s.is_empty())
                {
                    qs.push(format!("cursor={}", encode_component(cursor)));
                }
                let path = format!(
                    "/accounts/{}/r2/buckets/{}/objects?{}",
                    encode_component(acc),
                    encode_component(&params.bucket),
                    qs.join("&")
                );
                self.api_json(Method::GET, &path, None).await?
            } else {
                let mut args = vec![
                    "r2".to_string(),
                    "objects".to_string(),
                    "list".to_string(),
                    "--bucket-name".to_string(),
                    params.bucket.clone(),
                    "--per-page".to_string(),
                    params.max_keys.clamp(1, 1000).to_string(),
                ];
                if !params.prefix.is_empty() {
                    args.push("--prefix".to_string());
                    args.push(params.prefix.clone());
                }
                if let Some(delim) = params.delimiter.as_deref().filter(|s| !s.is_empty()) {
                    args.push("--delimiter".to_string());
                    args.push(delim.to_string());
                }
                if let Some(cursor) = params
                    .continuation_token
                    .as_deref()
                    .filter(|s| !s.is_empty())
                {
                    args.push("--cursor".to_string());
                    args.push(cursor.to_string());
                }
                self.run_cf_json(&args).await?
            };

            Ok(parse_r2_objects_value(&val, &params.bucket, &params.prefix))
        })
    }

    fn head_object(&self, bucket: &str, key: &str) -> BoxFuture<'_, SdkResult<ObjectHead>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            if self.api_token.is_some() {
                let (acc, tok) = self.require_account_and_token()?;
                let url = format!(
                    "{}/accounts/{}/r2/buckets/{}/objects/{}",
                    self.base_url,
                    encode_component(acc),
                    encode_component(&bucket),
                    encode_uri_path(key.trim_start_matches('/'))
                );
                let resp = self.client.head(&url).bearer_auth(tok).send().await?;
                let status = resp.status();
                if !status.is_success() {
                    return Err(parse_cf_error(status.as_u16(), ""));
                }
                Ok(ObjectHead {
                    key,
                    content_length: header_str(resp.headers(), "content-length")
                        .and_then(|s| s.parse::<u64>().ok())
                        .unwrap_or(0),
                    content_type: header_str(resp.headers(), "content-type"),
                    etag: header_str(resp.headers(), "etag")
                        .map(|s| s.trim_matches('"').to_string()),
                    last_modified: header_str(resp.headers(), "last-modified"),
                    storage_class: Some("Standard".to_string()),
                    crc64: None,
                    restore_status: None,
                    acl: None,
                    metadata: BTreeMap::new(),
                })
            } else {
                // `cf` CLI exposes object metadata via list --prefix <key>
                let page = self
                    .list_objects(&ListObjectsParams {
                        bucket,
                        prefix: key.clone(),
                        delimiter: None,
                        continuation_token: None,
                        max_keys: 5,
                    })
                    .await?;
                let matched = page.items.into_iter().find(|it| it.key == key);
                Ok(ObjectHead {
                    key,
                    content_length: matched.as_ref().map(|m| m.size).unwrap_or(0),
                    content_type: None,
                    etag: matched.as_ref().and_then(|m| m.etag.clone()),
                    last_modified: matched.as_ref().and_then(|m| m.last_modified.clone()),
                    storage_class: matched.and_then(|m| m.storage_class),
                    crc64: None,
                    restore_status: None,
                    acl: None,
                    metadata: BTreeMap::new(),
                })
            }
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
        let ct = content_type.map(ToString::to_string);
        Box::pin(async move {
            if self.api_token.is_some() {
                let (acc, tok) = self.require_account_and_token()?;
                let url = format!(
                    "{}/accounts/{}/r2/buckets/{}/objects/{}",
                    self.base_url,
                    encode_component(acc),
                    encode_component(&bucket),
                    encode_uri_path(key.trim_start_matches('/'))
                );
                let mut req = self.client.put(&url).bearer_auth(tok).body(body);
                if let Some(len) = content_length {
                    req = req.header("content-length", len.to_string());
                }
                if let Some(c) = ct {
                    req = req.header("content-type", c);
                }
                let resp = req.send().await?;
                let status = resp.status();
                let etag =
                    header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string());
                let text = resp.text().await.unwrap_or_default();
                if !status.is_success() {
                    return Err(parse_cf_error(status.as_u16(), &text));
                }
                Ok(PutResult { etag, crc64: None })
            } else {
                use http_body_util::BodyExt;
                let collected = body
                    .collect()
                    .await
                    .map_err(|e| SdkError::InvalidConfig(e.to_string()))?
                    .to_bytes();
                let tmp = std::env::temp_dir().join(format!(
                    "oss-cf-put-{}-{}.tmp",
                    std::process::id(),
                    chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
                ));
                tokio::fs::write(&tmp, &collected).await?;
                let res = self
                    .run_cf_raw(&[
                        "r2".to_string(),
                        "objects".to_string(),
                        "put".to_string(),
                        key,
                        "--bucket-name".to_string(),
                        bucket,
                        "--file".to_string(),
                        tmp.to_string_lossy().into_owned(),
                    ])
                    .await;
                let _ = tokio::fs::remove_file(&tmp).await;
                res?;
                Ok(PutResult::default())
            }
        })
    }

    fn initiate_multipart(
        &self,
        _bucket: &str,
        _key: &str,
        _content_type: Option<&str>,
    ) -> BoxFuture<'_, SdkResult<String>> {
        Box::pin(async {
            Err(SdkError::InvalidConfig(
                "Multipart upload requires R2 S3 Access Key & Secret Key".to_string(),
            ))
        })
    }

    fn upload_part(
        &self,
        _bucket: &str,
        _key: &str,
        _upload_id: &str,
        _part_number: u32,
        _body: Body,
        _content_length: u64,
    ) -> BoxFuture<'_, SdkResult<String>> {
        Box::pin(async {
            Err(SdkError::InvalidConfig(
                "Multipart upload requires R2 S3 Access Key & Secret Key".to_string(),
            ))
        })
    }

    fn complete_multipart(
        &self,
        _bucket: &str,
        _key: &str,
        _upload_id: &str,
        _parts: &[(u32, String)],
    ) -> BoxFuture<'_, SdkResult<PutResult>> {
        Box::pin(async {
            Err(SdkError::InvalidConfig(
                "Multipart upload requires R2 S3 Access Key & Secret Key".to_string(),
            ))
        })
    }

    fn abort_multipart(
        &self,
        _bucket: &str,
        _key: &str,
        _upload_id: &str,
    ) -> BoxFuture<'_, SdkResult<()>> {
        Box::pin(async { Ok(()) })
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
            if self.api_token.is_some() {
                let (acc, tok) = self.require_account_and_token()?;
                let url = format!(
                    "{}/accounts/{}/r2/buckets/{}/objects/{}",
                    self.base_url,
                    encode_component(acc),
                    encode_component(&bucket),
                    encode_uri_path(key.trim_start_matches('/'))
                );
                let mut req = self.client.get(&url).bearer_auth(tok);
                if let Some(start) = range_start {
                    req = req.header("range", format!("bytes={start}-"));
                }
                let resp = req.send().await?;
                let status = resp.status();
                if !status.is_success() {
                    let text = resp.text().await.unwrap_or_default();
                    return Err(parse_cf_error(status.as_u16(), &text));
                }
                let content_length = resp.content_length();
                let content_type = header_str(resp.headers(), "content-type");
                let etag =
                    header_str(resp.headers(), "etag").map(|s| s.trim_matches('"').to_string());
                let byte_stream = resp.bytes_stream().map_err(std::io::Error::other);
                Ok(DownloadResponse {
                    content_length,
                    content_type,
                    etag,
                    crc64: None,
                    stream: Box::pin(byte_stream),
                })
            } else {
                let bytes = self
                    .run_cf_raw(&[
                        "r2".to_string(),
                        "objects".to_string(),
                        "get".to_string(),
                        key,
                        "--bucket-name".to_string(),
                        bucket,
                    ])
                    .await?;
                let slice = match range_start {
                    Some(start) if (start as usize) < bytes.len() => {
                        Bytes::copy_from_slice(&bytes[start as usize..])
                    }
                    Some(_) => Bytes::new(),
                    None => Bytes::from(bytes),
                };
                let len = Some(slice.len() as u64);
                let stream = futures_util::stream::once(async move { Ok(slice) });
                Ok(DownloadResponse {
                    content_length: len,
                    content_type: None,
                    etag: None,
                    crc64: None,
                    stream: Box::pin(stream),
                })
            }
        })
    }

    fn copy_object(
        &self,
        src_bucket: &str,
        src_key: &str,
        dst_bucket: &str,
        dst_key: &str,
    ) -> BoxFuture<'_, SdkResult<()>> {
        let src_b = src_bucket.to_string();
        let src_k = src_key.to_string();
        let dst_b = dst_bucket.to_string();
        let dst_k = dst_key.to_string();
        Box::pin(async move {
            use futures_util::StreamExt;
            let mut resp = self.get_object_stream(&src_b, &src_k, None).await?;
            let mut buf = Vec::new();
            while let Some(chunk) = resp.stream.next().await {
                buf.extend_from_slice(&chunk?);
            }
            let len = Some(buf.len() as u64);
            let ct = resp.content_type.clone();
            self.put_object_body(&dst_b, &dst_k, Body::from(buf), len, ct.as_deref())
                .await?;
            Ok(())
        })
    }

    fn delete_object(&self, bucket: &str, key: &str) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        let key = key.to_string();
        Box::pin(async move {
            if self.api_token.is_some() {
                let (acc, _) = self.require_account_and_token()?;
                let path = format!(
                    "/accounts/{}/r2/buckets/{}/objects/{}",
                    encode_component(acc),
                    encode_component(&bucket),
                    encode_uri_path(key.trim_start_matches('/'))
                );
                self.api_json(Method::DELETE, &path, None).await?;
            } else {
                self.run_cf_raw(&[
                    "r2".to_string(),
                    "objects".to_string(),
                    "delete".to_string(),
                    key,
                    "--bucket-name".to_string(),
                    bucket,
                ])
                .await?;
            }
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
            if self.api_token.is_some() {
                let (acc, _) = self.require_account_and_token()?;
                let path = format!(
                    "/accounts/{}/r2/buckets/{}/objects",
                    encode_component(acc),
                    encode_component(&bucket)
                );
                for chunk in keys.chunks(1000) {
                    self.api_json(Method::DELETE, &path, Some(Value::from(chunk.to_vec())))
                        .await?;
                }
            } else {
                for key in keys {
                    self.delete_object(&bucket, &key).await?;
                }
            }
            Ok(())
        })
    }

    fn list_multipart_uploads(
        &self,
        _bucket: &str,
    ) -> BoxFuture<'_, SdkResult<Vec<MultipartUploadItem>>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    fn get_bucket_cors(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CorsRule>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            if self.api_token.is_none() {
                return Ok(Vec::new());
            }
            let (acc, _) = self.require_account_and_token()?;
            let path = format!(
                "/accounts/{}/r2/buckets/{}/cors",
                encode_component(acc),
                encode_component(&bucket)
            );
            let val = match self.api_json(Method::GET, &path, None).await {
                Ok(v) => v,
                Err(SdkError::NotFound(_)) => return Ok(Vec::new()),
                Err(e) => return Err(e),
            };
            let rules = val
                .get("result")
                .and_then(|r| r.get("rules"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            Ok(rules
                .into_iter()
                .map(|r| {
                    let allowed = r.get("allowed").unwrap_or(&Value::Null);
                    CorsRule {
                        id: r.get("id").and_then(Value::as_str).map(ToString::to_string),
                        allowed_origins: str_array(allowed.get("origins")),
                        allowed_methods: str_array(allowed.get("methods")),
                        allowed_headers: str_array(allowed.get("headers")),
                        expose_headers: str_array(r.get("exposeHeaders")),
                        max_age_seconds: r
                            .get("maxAgeSeconds")
                            .and_then(Value::as_u64)
                            .and_then(|n| u32::try_from(n).ok()),
                    }
                })
                .collect())
        })
    }

    fn put_bucket_cors(&self, bucket: &str, rules: &[CorsRule]) -> BoxFuture<'_, SdkResult<()>> {
        let bucket = bucket.to_string();
        let rules = rules.to_vec();
        Box::pin(async move {
            let (acc, _) = self.require_account_and_token()?;
            let path = format!(
                "/accounts/{}/r2/buckets/{}/cors",
                encode_component(acc),
                encode_component(&bucket)
            );
            let payload = serde_json::json!({
                "rules": rules.into_iter().map(|r| serde_json::json!({
                    "id": r.id,
                    "allowed": {
                        "origins": r.allowed_origins,
                        "methods": r.allowed_methods,
                        "headers": r.allowed_headers,
                    },
                    "exposeHeaders": r.expose_headers,
                    "maxAgeSeconds": r.max_age_seconds.unwrap_or(600),
                })).collect::<Vec<_>>()
            });
            self.api_json(Method::PUT, &path, Some(payload)).await?;
            Ok(())
        })
    }

    fn restore_object(
        &self,
        _bucket: &str,
        _key: &str,
        _days: u32,
    ) -> BoxFuture<'_, SdkResult<()>> {
        Box::pin(async {
            Err(SdkError::InvalidConfig(
                "Cloudflare R2 does not support archive restore".to_string(),
            ))
        })
    }

    fn get_bucket_stat(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketStat>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            let Some(acc) = self.account_id.as_deref() else {
                return Ok(None);
            };
            let Some(tok) = self.api_token.as_deref() else {
                return Ok(None);
            };
            fetch_r2_bucket_stat(&self.client, &self.base_url, acc, tok, &bucket).await
        })
    }

    fn list_cnames(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CnameInfo>>> {
        let bucket = bucket.to_string();
        Box::pin(async move {
            if let (Some(acc), Some(tok)) = (self.account_id.as_deref(), self.api_token.as_deref())
            {
                return fetch_r2_cnames(&self.client, &self.base_url, acc, tok, &bucket).await;
            }
            if let Ok(val) = self
                .run_cf_json(&[
                    "r2".to_string(),
                    "buckets".to_string(),
                    "domains".to_string(),
                    "custom".to_string(),
                    "list".to_string(),
                    "--bucket-name".to_string(),
                    bucket,
                ])
                .await
            {
                let mut out = Vec::new();
                let list = val
                    .get("domains")
                    .or_else(|| val.get("result").and_then(|r| r.get("domains")))
                    .and_then(Value::as_array)
                    .or_else(|| val.as_array());
                if let Some(arr) = list {
                    for item in arr {
                        if let Some(d) = item.get("domain").and_then(Value::as_str) {
                            out.push(CnameInfo {
                                domain: d.to_string(),
                                status: "Enabled".to_string(),
                                last_modified: None,
                                certificate_status: None,
                            });
                        }
                    }
                }
                return Ok(out);
            }
            Ok(Vec::new())
        })
    }

    fn presign_url(&self, _opts: &PresignOptions) -> SdkResult<String> {
        Err(SdkError::InvalidConfig(
            "Presigned S3 URLs require R2 S3 AccessKey / SecretKey; use a Custom Domain URL or add R2 S3 keys"
                .to_string(),
        ))
    }
}

fn parse_r2_buckets_value(val: &Value) -> Vec<BucketSummary> {
    let arr = val
        .get("result")
        .and_then(|r| r.get("buckets"))
        .and_then(Value::as_array)
        .or_else(|| val.get("result").and_then(Value::as_array))
        .or_else(|| val.get("buckets").and_then(Value::as_array))
        .or_else(|| val.as_array());

    let Some(items) = arr else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|b| {
            let name = b.get("name").and_then(Value::as_str)?.trim().to_string();
            if name.is_empty() {
                return None;
            }
            let loc = b
                .get("location")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| "auto".to_string());
            Some(BucketSummary {
                name,
                location: Some(loc.clone()),
                region: Some(loc),
                creation_date: b
                    .get("creation_date")
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
                extranet_endpoint: None,
                intranet_endpoint: None,
                storage_class: b
                    .get("storage_class")
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
            })
        })
        .collect()
}

fn parse_r2_objects_value(val: &Value, bucket: &str, requested_prefix: &str) -> ListObjectsPage {
    let mut items = Vec::new();
    let result = val.get("result").unwrap_or(val);
    let info = val.get("result_info");

    if let Some(delimited) = info
        .and_then(|ri| ri.get("delimited"))
        .and_then(Value::as_array)
        .or_else(|| result.get("delimited").and_then(Value::as_array))
    {
        for p in delimited {
            let Some(key) = p.as_str().map(ToString::to_string) else {
                continue;
            };
            let name = key
                .strip_prefix(requested_prefix)
                .unwrap_or(&key)
                .trim_end_matches('/')
                .to_string();
            items.push(ObjectItem {
                key,
                name,
                is_dir: true,
                size: 0,
                last_modified: None,
                last_modified_ms: None,
                etag: None,
                storage_class: None,
                restore_status: None,
            });
        }
    }

    let obj_arr = result
        .as_array()
        .or_else(|| result.get("objects").and_then(Value::as_array));
    if let Some(arr) = obj_arr {
        for o in arr {
            let Some(key) = o
                .get("key")
                .and_then(Value::as_str)
                .map(ToString::to_string)
            else {
                continue;
            };
            let is_dir =
                key.ends_with('/') && o.get("size").and_then(Value::as_u64).unwrap_or(0) == 0;
            let name = key
                .strip_prefix(requested_prefix)
                .unwrap_or(&key)
                .trim_end_matches('/')
                .to_string();
            if name.is_empty() && is_dir {
                continue;
            }
            let lm = o
                .get("last_modified")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            let lm_ms = lm.as_deref().and_then(parse_timestamp_ms);
            items.push(ObjectItem {
                key,
                name,
                is_dir,
                size: o.get("size").and_then(Value::as_u64).unwrap_or(0),
                last_modified: lm,
                last_modified_ms: lm_ms,
                etag: o
                    .get("etag")
                    .and_then(Value::as_str)
                    .map(|s| s.trim_matches('"').to_string()),
                storage_class: o
                    .get("storage_class")
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
                restore_status: None,
            });
        }
    }

    let is_truncated = info
        .and_then(|ri| ri.get("is_truncated"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let cursor = info
        .and_then(|ri| ri.get("cursor"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    ListObjectsPage {
        bucket: bucket.to_string(),
        prefix: requested_prefix.to_string(),
        items,
        is_truncated,
        next_continuation_token: cursor,
    }
}

fn parse_cf_error(status: u16, body: &str) -> SdkError {
    if let Ok(val) = serde_json::from_str::<Value>(body)
        && let Some(first) = val
            .get("errors")
            .and_then(Value::as_array)
            .and_then(|a| a.first())
    {
        let code = first.get("code").and_then(Value::as_u64);
        let msg = first
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("Cloudflare API error")
            .to_string();
        if status == 401 || code == Some(10000) || code == Some(9109) {
            return SdkError::Auth(msg);
        }
        if status == 403 {
            return SdkError::Permission(msg);
        }
        if status == 404 || code == Some(10006) || code == Some(10007) {
            return SdkError::NotFound(msg);
        }
        if status == 409 {
            return SdkError::Conflict(msg);
        }
        return SdkError::Http {
            status,
            code: code.map(|c| c.to_string()),
            message: msg,
            request_id: None,
        };
    }
    match status {
        401 => SdkError::Auth("Cloudflare authentication failed".to_string()),
        403 => SdkError::Permission("Cloudflare permission denied".to_string()),
        404 => SdkError::NotFound("Cloudflare R2 resource not found".to_string()),
        409 => SdkError::Conflict("Cloudflare R2 resource conflict".to_string()),
        _ => SdkError::Http {
            status,
            code: None,
            message: if body.trim().is_empty() {
                format!("Cloudflare HTTP {status}")
            } else {
                body.chars().take(300).collect()
            },
            request_id: None,
        },
    }
}

fn extract_json_from_cli_output(raw: &[u8]) -> SdkResult<Value> {
    let text = String::from_utf8_lossy(raw);
    if let Ok(v) = serde_json::from_str::<Value>(text.trim()) {
        return Ok(v);
    }
    for (idx, ch) in text.char_indices() {
        if (ch == '{' || ch == '[')
            && let Ok(v) = serde_json::from_str::<Value>(text[idx..].trim())
        {
            return Ok(v);
        }
    }
    Err(SdkError::XmlParse(format!(
        "Could not find JSON payload in `cf` output: {}",
        text.chars().take(200).collect::<String>()
    )))
}

fn value_to_u64(v: Option<&Value>) -> u64 {
    match v {
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<u64>().unwrap_or(0),
        _ => 0,
    }
}

fn str_array(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(ToString::to_string))
                .collect()
        })
        .unwrap_or_default()
}
