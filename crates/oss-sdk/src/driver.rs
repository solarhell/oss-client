use std::future::Future;
use std::pin::Pin;

use bytes::Bytes;
use futures_util::Stream;
use reqwest::Body;
use tokio_util::sync::CancellationToken;

use crate::aliyun::AliyunOssDriver;
use crate::error::{SdkError, SdkResult};
use crate::model::{
    AccountProfile, BucketAcl, BucketEncryption, BucketInfo, BucketReferer, BucketStat,
    BucketSummary, BucketTag, CnameInfo, ConnectionReport, CorsRule, CreateBucketRequest,
    DirectoryStats, DriverCapabilities, LifecycleRule, ListObjectsPage, ListObjectsParams,
    MetaQueryStatus, MultipartUploadItem, ObjectHead, ObjectItem, PresignOptions, ProviderKind,
    StorageClassStat,
};
use crate::r2_api::CloudflareR2ApiDriver;
use crate::s3::S3V4Driver;

/// Boxed future helper for object-safe async driver methods without extra macro dependencies.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Stream chunk returned when downloading object content.
pub type ByteStream = Pin<Box<dyn Stream<Item = Result<Bytes, std::io::Error>> + Send + 'static>>;

/// Result of putting an entire object or completing a multipart upload.
#[derive(Debug, Clone, Default)]
pub struct PutResult {
    /// Server-returned ETag (quotes trimmed).
    pub etag: Option<String>,
    /// Server-returned Aliyun OSS CRC64 ECMA decimal string, if present.
    pub crc64: Option<String>,
}

/// Result of downloading an object stream.
pub struct DownloadResponse {
    /// Content byte length, if known from HTTP `Content-Length`.
    pub content_length: Option<u64>,
    /// Content-Type header, if any.
    pub content_type: Option<String>,
    /// Server ETag header.
    pub etag: Option<String>,
    /// Server CRC64 decimal digest header, if returned.
    pub crc64: Option<String>,
    /// Streaming byte payload.
    pub stream: ByteStream,
}

/// Unified asynchronous object storage driver trait implemented by both `S3V4Driver`
/// and `AliyunOssDriver`.
pub trait StorageDriver: Send + Sync {
    /// Capability flags advertised by this backend.
    fn capabilities(&self) -> DriverCapabilities;

    /// Verifies credentials/connectivity and collects latency + capability report.
    fn test_connection(&self) -> BoxFuture<'_, SdkResult<ConnectionReport>>;

    /// Lists all visible buckets for the account.
    fn list_buckets(&self) -> BoxFuture<'_, SdkResult<Vec<BucketSummary>>>;

    /// Creates a new bucket.
    fn create_bucket(&self, req: &CreateBucketRequest) -> BoxFuture<'_, SdkResult<()>>;

    /// Deletes an existing empty bucket.
    fn delete_bucket(&self, bucket: &str) -> BoxFuture<'_, SdkResult<()>>;

    /// Lists a single page of objects and common folder prefixes.
    fn list_objects(&self, params: &ListObjectsParams)
    -> BoxFuture<'_, SdkResult<ListObjectsPage>>;

    /// Fetches detailed metadata headers for a single object.
    fn head_object(&self, bucket: &str, key: &str) -> BoxFuture<'_, SdkResult<ObjectHead>>;

    /// Uploads a single object payload (non-multipart) from a streamable HTTP body.
    fn put_object_body(
        &self,
        bucket: &str,
        key: &str,
        body: Body,
        content_length: Option<u64>,
        content_type: Option<&str>,
    ) -> BoxFuture<'_, SdkResult<PutResult>>;

    /// Initiates a multipart upload and returns the `UploadId`.
    fn initiate_multipart(
        &self,
        bucket: &str,
        key: &str,
        content_type: Option<&str>,
    ) -> BoxFuture<'_, SdkResult<String>>;

    /// Uploads a single part (`1..=10000`) and returns its server `ETag`.
    fn upload_part(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
        part_number: u32,
        body: Body,
        content_length: u64,
    ) -> BoxFuture<'_, SdkResult<String>>;

    /// Completes a multipart upload with ordered `(part_number, etag)` pairs.
    fn complete_multipart(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
        parts: &[(u32, String)],
    ) -> BoxFuture<'_, SdkResult<PutResult>>;

    /// Aborts an in-flight multipart upload.
    fn abort_multipart(
        &self,
        bucket: &str,
        key: &str,
        upload_id: &str,
    ) -> BoxFuture<'_, SdkResult<()>>;

    /// Downloads object bytes as an async stream.
    fn get_object_stream(
        &self,
        bucket: &str,
        key: &str,
        range_start: Option<u64>,
    ) -> BoxFuture<'_, SdkResult<DownloadResponse>>;

    /// Copies an object server-side within or across buckets.
    fn copy_object(
        &self,
        src_bucket: &str,
        src_key: &str,
        dst_bucket: &str,
        dst_key: &str,
    ) -> BoxFuture<'_, SdkResult<()>>;

    /// Deletes a single object key.
    fn delete_object(&self, bucket: &str, key: &str) -> BoxFuture<'_, SdkResult<()>>;

    /// Deletes a batch of keys in chunks of up to 1000 per request.
    fn delete_objects(&self, bucket: &str, keys: &[String]) -> BoxFuture<'_, SdkResult<()>>;

    /// Lists incomplete multipart uploads inside a bucket.
    fn list_multipart_uploads(
        &self,
        bucket: &str,
    ) -> BoxFuture<'_, SdkResult<Vec<MultipartUploadItem>>>;

    /// Fetches CORS configuration rules (`NotFound` treated as empty rule list by drivers).
    fn get_bucket_cors(&self, bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CorsRule>>>;

    /// Updates CORS configuration rules on a bucket.
    fn put_bucket_cors(&self, bucket: &str, rules: &[CorsRule]) -> BoxFuture<'_, SdkResult<()>>;

    /// Unfreezes an Archive / ColdArchive object for `days`.
    fn restore_object(&self, bucket: &str, key: &str, days: u32) -> BoxFuture<'_, SdkResult<()>>;

    /// Reads object-level ACL (`default`, `private`, `public-read`, `public-read-write`), if supported.
    fn get_object_acl(
        &self,
        _bucket: &str,
        _key: &str,
    ) -> BoxFuture<'_, SdkResult<Option<BucketAcl>>> {
        Box::pin(async { Ok(None) })
    }

    /// Updates object-level ACL (`default`, `private`, `public-read`, `public-read-write`).
    fn put_object_acl(
        &self,
        _bucket: &str,
        _key: &str,
        _acl: &BucketAcl,
    ) -> BoxFuture<'_, SdkResult<()>> {
        Box::pin(async {
            Err(SdkError::InvalidConfig(
                "PutObjectAcl is not supported by this provider".to_string(),
            ))
        })
    }

    /// Returns storage usage statistics (`AliyunOss` native API; unsupported elsewhere returns `None`).
    fn get_bucket_stat(&self, _bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketStat>>> {
        Box::pin(async { Ok(None) })
    }

    /// Returns detailed bucket info (`AliyunOss` native API; elsewhere `None`).
    fn get_bucket_info(&self, _bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketInfo>>> {
        Box::pin(async { Ok(None) })
    }

    /// Returns custom CNAME bindings (`AliyunOss` native API; elsewhere empty).
    fn list_cnames(&self, _bucket: &str) -> BoxFuture<'_, SdkResult<Vec<CnameInfo>>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    /// Returns hotlink protection (Referer) settings (`AliyunOss` native API; elsewhere `None`).
    fn get_bucket_referer(&self, _bucket: &str) -> BoxFuture<'_, SdkResult<Option<BucketReferer>>> {
        Box::pin(async { Ok(None) })
    }

    /// Returns default server-side encryption settings (`AliyunOss` native API; elsewhere `None`).
    fn get_bucket_encryption(
        &self,
        _bucket: &str,
    ) -> BoxFuture<'_, SdkResult<Option<BucketEncryption>>> {
        Box::pin(async { Ok(None) })
    }

    /// Returns lifecycle rules (`AliyunOss` native API; elsewhere empty).
    fn get_bucket_lifecycle(&self, _bucket: &str) -> BoxFuture<'_, SdkResult<Vec<LifecycleRule>>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    /// Returns bucket governance tags (`AliyunOss` native API; elsewhere empty).
    fn get_bucket_tags(&self, _bucket: &str) -> BoxFuture<'_, SdkResult<Vec<BucketTag>>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    /// Returns MetaQuery indexing status (`AliyunOss` native API; elsewhere `None`).
    fn get_meta_query_status(
        &self,
        _bucket: &str,
    ) -> BoxFuture<'_, SdkResult<Option<MetaQueryStatus>>> {
        Box::pin(async { Ok(None) })
    }

    /// Aggregates directory stats using MetaQuery when enabled and available.
    fn meta_query_directory_stats(
        &self,
        _bucket: &str,
        _prefix: &str,
    ) -> BoxFuture<'_, SdkResult<Option<DirectoryStats>>> {
        Box::pin(async { Ok(None) })
    }

    /// Generates a presigned or custom-domain share URL locally without network calls.
    fn presign_url(&self, opts: &PresignOptions) -> SdkResult<String>;
}

/// Instantiates the appropriate `StorageDriver` implementation for `profile`.
pub fn create_driver(
    profile: AccountProfile,
    global_proxy: Option<&str>,
) -> SdkResult<Box<dyn StorageDriver>> {
    match profile.provider {
        ProviderKind::AliyunOss => Ok(Box::new(AliyunOssDriver::new(profile, global_proxy)?)),
        ProviderKind::CloudflareR2 => {
            let has_s3_keys =
                !profile.access_key.trim().is_empty() && !profile.secret_key.trim().is_empty();
            let has_cf_auth = profile
                .cf_api_token
                .as_deref()
                .is_some_and(|s| !s.trim().is_empty())
                || profile
                    .cf_profile
                    .as_deref()
                    .is_some_and(|s| !s.trim().is_empty());
            if !has_s3_keys && has_cf_auth {
                Ok(Box::new(CloudflareR2ApiDriver::new(profile, global_proxy)?))
            } else {
                Ok(Box::new(S3V4Driver::new(profile, global_proxy)?))
            }
        }
        _ => Ok(Box::new(S3V4Driver::new(profile, global_proxy)?)),
    }
}

/// Recursively indexes every object under `bucket` + `prefix` with cancellation and progress hooks.
pub async fn list_all_objects<F>(
    driver: &dyn StorageDriver,
    bucket: &str,
    prefix: &str,
    cancel: &CancellationToken,
    mut on_page: F,
) -> SdkResult<Vec<ObjectItem>>
where
    F: FnMut(usize) + Send,
{
    let mut all = Vec::new();
    let mut token: Option<String> = None;

    loop {
        if cancel.is_cancelled() {
            return Err(SdkError::Cancelled);
        }
        let page = driver
            .list_objects(&ListObjectsParams {
                bucket: bucket.to_string(),
                prefix: prefix.to_string(),
                delimiter: None,
                continuation_token: token,
                max_keys: 1000,
            })
            .await?;

        for item in page.items {
            if !item.is_dir {
                all.push(item);
            }
        }
        on_page(all.len());

        if !page.is_truncated || page.next_continuation_token.is_none() {
            break;
        }
        token = page.next_continuation_token;
    }

    Ok(all)
}

/// Computes recursive object count, total size, nested subfolder count, and storage-class breakdown for `prefix`.
pub async fn compute_directory_stats(
    driver: &dyn StorageDriver,
    bucket: &str,
    prefix: &str,
    max_pages: usize,
) -> SdkResult<DirectoryStats> {
    let trimmed = prefix.trim_start_matches('/');
    let norm_prefix = if trimmed.is_empty() {
        String::new()
    } else if trimmed.ends_with('/') {
        trimmed.to_string()
    } else {
        format!("{trimmed}/")
    };

    let mut token: Option<String> = None;
    let mut object_count: u64 = 0;
    let mut total_bytes: u64 = 0;
    let mut subdirs: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut by_class: std::collections::BTreeMap<String, (u64, u64)> =
        std::collections::BTreeMap::new();
    let mut truncated = false;
    let limit = max_pages.max(1);

    for page_idx in 0..limit {
        let page = driver
            .list_objects(&ListObjectsParams {
                bucket: bucket.to_string(),
                prefix: norm_prefix.clone(),
                delimiter: None,
                continuation_token: token,
                max_keys: 1000,
            })
            .await?;

        for item in page.items {
            let Some(rel) = item.key.strip_prefix(&norm_prefix) else {
                continue;
            };
            if rel.is_empty() {
                continue;
            }

            let is_dir_marker = rel.ends_with('/') && item.size == 0;
            if is_dir_marker {
                let rel_trim = rel.trim_end_matches('/');
                if !rel_trim.is_empty() {
                    let mut acc = String::new();
                    for seg in rel_trim.split('/') {
                        if seg.is_empty() {
                            continue;
                        }
                        if !acc.is_empty() {
                            acc.push('/');
                        }
                        acc.push_str(seg);
                        subdirs.insert(acc.clone());
                    }
                }
                continue;
            }

            if item.is_dir {
                continue;
            }

            object_count = object_count.saturating_add(1);
            total_bytes = total_bytes.saturating_add(item.size);

            if let Some(last_slash) = rel.rfind('/') {
                let dir_part = &rel[..last_slash];
                let mut acc = String::new();
                for seg in dir_part.split('/') {
                    if seg.is_empty() {
                        continue;
                    }
                    if !acc.is_empty() {
                        acc.push('/');
                    }
                    acc.push_str(seg);
                    subdirs.insert(acc.clone());
                }
            }

            let class_name = item
                .storage_class
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Standard")
                .to_string();
            let entry = by_class.entry(class_name).or_insert((0, 0));
            entry.0 = entry.0.saturating_add(1);
            entry.1 = entry.1.saturating_add(item.size);
        }

        if !page.is_truncated || page.next_continuation_token.is_none() {
            break;
        }
        if page_idx + 1 >= limit {
            truncated = true;
            break;
        }
        token = page.next_continuation_token;
    }

    let mut by_storage_class: Vec<StorageClassStat> = by_class
        .into_iter()
        .map(|(storage_class, (count, bytes))| StorageClassStat {
            storage_class,
            object_count: count,
            total_bytes: bytes,
        })
        .collect();
    by_storage_class.sort_by(|a, b| {
        b.total_bytes
            .cmp(&a.total_bytes)
            .then_with(|| a.storage_class.cmp(&b.storage_class))
    });

    Ok(DirectoryStats {
        prefix: norm_prefix,
        object_count,
        total_bytes,
        subdir_count: subdirs.len() as u64,
        truncated,
        by_storage_class,
        source: Some("list_objects".to_string()),
    })
}

/// Computes directory statistics using MetaQuery when enabled (`Running`), falling back to `ListObjectsV2`.
pub async fn compute_directory_stats_prefer_meta_query(
    driver: &dyn StorageDriver,
    bucket: &str,
    prefix: &str,
    max_pages: usize,
) -> SdkResult<DirectoryStats> {
    if let Ok(Some(status)) = driver.get_meta_query_status(bucket).await
        && status.state.eq_ignore_ascii_case("Running")
        && let Ok(Some(stats)) = driver.meta_query_directory_stats(bucket, prefix).await
    {
        return Ok(stats);
    }
    compute_directory_stats(driver, bucket, prefix, max_pages).await
}

/// Builds a public (unsigned) or custom-domain URL for an object, applying an optional style suffix.
pub fn build_public_url(profile: &AccountProfile, opts: &PresignOptions) -> SdkResult<String> {
    let custom = opts
        .custom_domain
        .as_deref()
        .or(profile.default_custom_domain.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let encoded_key = crate::signer::encode_uri_path(opts.key.trim_start_matches('/'));
    let mut base = if let Some(domain) = custom {
        let with_scheme = if domain.contains("://") {
            domain.to_string()
        } else {
            format!("https://{domain}")
        };
        let mut u = url::Url::parse(&with_scheme)?;
        u.set_path(&format!("/{encoded_key}"));
        u.to_string()
    } else {
        let endpoint = profile.resolved_endpoint()?;
        let target = crate::signer::s3_v4::resolve_s3_target(
            &endpoint,
            Some(&opts.bucket),
            Some(&opts.key),
            profile.force_path_style,
            &[],
        )?;
        target.url.to_string()
    };

    if let Some(style) = opts
        .image_style
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if style.starts_with('?')
            || style.starts_with('/')
            || style.starts_with('-')
            || style.starts_with('!')
        {
            base.push_str(style);
        } else {
            base.push('?');
            base.push_str(style);
        }
    }
    Ok(base)
}
