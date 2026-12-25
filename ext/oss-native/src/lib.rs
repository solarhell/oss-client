//! Native NSH bridge crate connecting the pure-Rust `oss-sdk` engine to the TSX desktop UI.

mod runtime;
mod storage;
mod transfers;

use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex};

use nsh_core::prelude::*;
use oss_sdk::SdkResult;
use oss_sdk::driver::{StorageDriver, build_public_url, create_driver, list_all_objects};
use oss_sdk::model::{
    AccountProfile, BucketAcl, BucketEncryption, BucketInfo, BucketReferer, BucketStat,
    BucketSummary, BucketTag, CnameInfo, CorsRule, LifecycleRule, ListObjectsParams,
    MetaQueryStatus, MultipartUploadItem, PresignOptions, ProviderKind,
};
use oss_sdk::sync::{SyncMode, SyncPlan, TrashHook, compute_sync_plan, execute_sync_plan};
use serde::Serialize;
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;

use storage::{
    AppSettingsDisk, BucketPref, PersistedAppState, app_cache_dir, default_downloads_dir,
    detect_local_cli_profiles, load_persisted_state, save_persisted_state,
};
use transfers::TransferQueueEngine;

static STATE: LazyLock<Mutex<PersistedAppState>> =
    LazyLock::new(|| Mutex::new(load_persisted_state()));

static QUEUE: LazyLock<Arc<TransferQueueEngine>> = LazyLock::new(TransferQueueEngine::new);

static INDEX_CANCELS: LazyLock<Mutex<HashMap<String, CancellationToken>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

static SYNC_CANCEL: LazyLock<Mutex<Option<CancellationToken>>> = LazyLock::new(|| Mutex::new(None));

static BUCKET_REGIONS: LazyLock<Mutex<HashMap<(String, String), String>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Native module entrypoint registered into NSH's JS runtime.
#[native_module("oss-native")]
pub fn native(registry: &mut Registry) {
    registry.module::<OssBridge>();
}

/// Bridge exposing object storage operations, persisted accounts, transfer queue,
/// directory sync, and native OS dialogs to TSX.
#[module]
pub struct OssBridge;

#[derive(Serialize)]
struct BucketDetailsBundle {
    stat: Option<BucketStat>,
    info: Option<BucketInfo>,
    cnames: Vec<CnameInfo>,
    cors: Vec<CorsRule>,
    multipart_uploads: Vec<MultipartUploadItem>,
    referer: Option<BucketReferer>,
    encryption: Option<BucketEncryption>,
    lifecycle: Vec<LifecycleRule>,
    tags: Vec<BucketTag>,
    meta_query: Option<MetaQueryStatus>,
}

#[derive(Serialize)]
struct ProviderPresetRow {
    id: &'static str,
    display_name: &'static str,
    default_region: &'static str,
    default_force_path_style: bool,
    needs_account_id: bool,
    supports_aliyun_extensions: bool,
    regions: &'static [oss_sdk::model::RegionPreset],
}

async fn run_sdk<T, F>(fut: F) -> Result<T, String>
where
    F: Future<Output = SdkResult<T>> + Send + 'static,
    T: Send + 'static,
{
    runtime::capture_current_runtime();
    match runtime::spawn_bg(fut).await {
        Ok(inner) => inner.map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    }
}

#[module]
impl OssBridge {
    /// Returns the pure-Rust `oss-sdk` crate version.
    pub fn sdk_version() -> String {
        oss_sdk::sdk_version().to_string()
    }

    /// Returns the built-in cloud provider presets (regions, defaults, capabilities) as JSON.
    pub fn provider_presets_json() -> String {
        let rows: Vec<ProviderPresetRow> = ProviderKind::all()
            .iter()
            .map(|p| {
                let pr = p.preset();
                ProviderPresetRow {
                    id: pr.id,
                    display_name: pr.display_name,
                    default_region: pr.default_region,
                    default_force_path_style: pr.default_force_path_style,
                    needs_account_id: pr.needs_account_id,
                    supports_aliyun_extensions: pr.supports_aliyun_extensions,
                    regions: pr.regions,
                }
            })
            .collect();
        serde_json::to_string(&rows).unwrap_or_else(|_| "[]".to_string())
    }

    /// Loads persisted application state (accounts, bucket preferences, settings) as JSON.
    pub fn load_state_json() -> String {
        let guard = STATE.lock().expect("state lock");
        serde_json::to_string(&*guard).unwrap_or_else(|_| "{}".to_string())
    }

    /// Saves updated settings JSON cleanly to disk.
    pub fn save_settings_json(settings_json: String) -> Result<(), String> {
        let settings: AppSettingsDisk =
            serde_json::from_str(&settings_json).map_err(|e| e.to_string())?;
        let mut guard = STATE.lock().expect("state lock");
        guard.settings = settings;
        save_persisted_state(&guard)
    }

    /// Saves per-bucket domain / image-style / prefix preferences cleanly to disk.
    pub fn save_bucket_pref(
        account_id: String,
        bucket: String,
        pref_json: String,
    ) -> Result<(), String> {
        let pref: BucketPref = serde_json::from_str(&pref_json).map_err(|e| e.to_string())?;
        let mut guard = STATE.lock().expect("state lock");
        guard
            .bucket_prefs
            .insert(format!("{account_id}::{bucket}"), pref);
        save_persisted_state(&guard)
    }

    /// Creates or updates a cloud storage account profile cleanly on disk and returns updated state JSON.
    pub fn upsert_account_json(profile_json: String) -> Result<String, String> {
        let mut profile: AccountProfile =
            serde_json::from_str(&profile_json).map_err(|e| e.to_string())?;
        if profile.uuid.trim().is_empty() {
            profile.uuid = uuid::Uuid::new_v4().to_string();
        }
        let mut guard = STATE.lock().expect("state lock");
        if let Some(slot) = guard.accounts.iter_mut().find(|a| a.uuid == profile.uuid) {
            *slot = profile.clone();
        } else {
            guard.accounts.push(profile.clone());
        }
        if guard.active_account_id.is_none() {
            guard.active_account_id = Some(profile.uuid);
        }
        save_persisted_state(&guard)?;
        serde_json::to_string(&*guard).map_err(|e| e.to_string())
    }

    /// Deletes an account by UUID and returns updated persisted state JSON.
    pub fn remove_account(uuid: String) -> Result<String, String> {
        let mut guard = STATE.lock().expect("state lock");
        guard.accounts.retain(|a| a.uuid != uuid);
        if guard.active_account_id.as_deref() == Some(&uuid) {
            guard.active_account_id = guard.accounts.first().map(|a| a.uuid.clone());
        }
        save_persisted_state(&guard)?;
        serde_json::to_string(&*guard).map_err(|e| e.to_string())
    }

    /// Switches active account UUID and persists selection.
    pub fn set_active_account(uuid: Option<String>) -> Result<(), String> {
        let mut guard = STATE.lock().expect("state lock");
        guard.active_account_id = uuid;
        save_persisted_state(&guard)
    }

    /// Scans `~/.aliyun/config.json`, `~/.ossutilconfig`, and local `cf` CLI without blocking the UI thread.
    pub async fn detect_cli_profiles() -> Result<String, String> {
        runtime::capture_current_runtime();
        let profiles = runtime::spawn_blocking_bg(detect_local_cli_profiles)
            .await
            .map_err(|e| e.to_string())?;
        serde_json::to_string(&profiles).map_err(|e| e.to_string())
    }

    /// Imports selected (or all when `ids_json` is empty `[]`) local CLI profiles off the UI thread
    /// and returns `{ state, report }` JSON.
    pub async fn import_cli_profiles(ids_json: String) -> Result<String, String> {
        runtime::capture_current_runtime();
        let ids: Vec<String> = serde_json::from_str(&ids_json).map_err(|e| e.to_string())?;
        let records = runtime::spawn_blocking_bg(storage::collect_local_cli_records)
            .await
            .map_err(|e| e.to_string())?;
        let mut guard = STATE.lock().expect("state lock");
        let report = storage::import_cli_records_into_state(&mut guard, records, &ids)?;
        save_persisted_state(&guard)?;
        serde_json::to_string(&serde_json::json!({
            "state": &*guard,
            "report": report,
        }))
        .map_err(|e| e.to_string())
    }

    /// Returns application cache directory path used for preview staging and sync logs.
    pub fn cache_dir() -> String {
        app_cache_dir().to_string_lossy().into_owned()
    }

    /// Returns the OS default Downloads folder path.
    pub fn default_downloads_dir() -> String {
        default_downloads_dir().to_string_lossy().into_owned()
    }

    /// Generates a clipboard screenshot filename according to the selected naming rule.
    pub fn format_paste_filename(rule: String, ext: String) -> String {
        let suffix = ext.trim_start_matches('.');
        let ext_clean = if suffix.is_empty() { "png" } else { suffix };
        match rule.as_str() {
            "timestamp" => {
                let ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                format!("{ms}.{ext_clean}")
            }
            "uuid" => {
                let id = uuid::Uuid::new_v4().simple().to_string();
                format!("paste-{}.{ext_clean}", &id[..12])
            }
            _ => {
                let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
                let rand = &uuid::Uuid::new_v4().simple().to_string()[..6];
                format!("screenshot-{stamp}-{rand}.{ext_clean}")
            }
        }
    }

    /// Tests cloud credentials and network connectivity; resolves to `ConnectionReport` JSON.
    pub async fn test_connection(
        profile_json: String,
        global_proxy: Option<String>,
    ) -> Result<String, String> {
        let profile: AccountProfile =
            serde_json::from_str(&profile_json).map_err(|e| e.to_string())?;
        let res = run_sdk(async move {
            let driver = create_driver(profile, global_proxy.as_deref())?;
            driver.test_connection().await
        })
        .await?;
        serde_json::to_string(&res).map_err(|e| e.to_string())
    }

    /// Lists all accessible buckets for the specified account (falling back to scoped RAM rules if `ListBuckets` is denied).
    pub async fn list_buckets(account_id: String) -> Result<String, String> {
        let (profile, proxy) = resolve_account_and_proxy(&account_id)?;
        let scoped_fallback = profile.effective_scoped_buckets();
        let default_region = profile.resolved_region();
        let acc_for_cache = account_id.clone();

        let res = run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            match driver.list_buckets().await {
                Ok(list) => Ok(list),
                Err(oss_sdk::SdkError::Permission(_msg)) if !scoped_fallback.is_empty() => {
                    Ok(scoped_fallback
                        .into_iter()
                        .map(|s| BucketSummary {
                            name: s.bucket,
                            region: Some(s.region.unwrap_or_else(|| default_region.clone())),
                            ..Default::default()
                        })
                        .collect())
                }
                Err(oss_sdk::SdkError::Permission(msg)) => Err(oss_sdk::SdkError::Permission(msg)),
                Err(e) => Err(e),
            }
        })
        .await?;

        if let Ok(mut reg_map) = BUCKET_REGIONS.lock() {
            for b in &res {
                if let Some(hint) = b
                    .extranet_endpoint
                    .as_deref()
                    .or(b.location.as_deref())
                    .or(b.region.as_deref())
                {
                    reg_map.insert((acc_for_cache.clone(), b.name.clone()), hint.to_string());
                }
            }
        }
        serde_json::to_string(&res).map_err(|e| e.to_string())
    }

    /// Permanently deletes an empty bucket.
    pub async fn delete_bucket(account_id: String, bucket: String) -> Result<(), String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            driver.delete_bucket(&bucket).await
        })
        .await
    }

    /// Queries bucket telemetry, ACL/info, CNAME bindings, CORS rules, and active multipart uploads.
    pub async fn bucket_details(account_id: String, bucket: String) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let bundle = run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            let (
                stat_res,
                info_res,
                cnames_res,
                cors_res,
                multipart_res,
                referer_res,
                encryption_res,
                lifecycle_res,
                tags_res,
                meta_query_res,
            ) = tokio::join!(
                driver.get_bucket_stat(&bucket),
                driver.get_bucket_info(&bucket),
                driver.list_cnames(&bucket),
                driver.get_bucket_cors(&bucket),
                driver.list_multipart_uploads(&bucket),
                driver.get_bucket_referer(&bucket),
                driver.get_bucket_encryption(&bucket),
                driver.get_bucket_lifecycle(&bucket),
                driver.get_bucket_tags(&bucket),
                driver.get_meta_query_status(&bucket),
            );
            Ok(BucketDetailsBundle {
                stat: stat_res.ok().flatten(),
                info: info_res.ok().flatten(),
                cnames: cnames_res.unwrap_or_default(),
                cors: cors_res.unwrap_or_default(),
                multipart_uploads: multipart_res.unwrap_or_default(),
                referer: referer_res.ok().flatten(),
                encryption: encryption_res.ok().flatten(),
                lifecycle: lifecycle_res.unwrap_or_default(),
                tags: tags_res.unwrap_or_default(),
                meta_query: meta_query_res.ok().flatten(),
            })
        })
        .await?;
        serde_json::to_string(&bundle).map_err(|e| e.to_string())
    }

    /// Batch-fetches `BucketInfo` (ACL, storage class, location, redundancy, versioning, endpoints)
    /// for buckets whose driver supports `supports_bucket_info`.
    pub async fn bucket_infos_batch(
        account_id: String,
        buckets_json: String,
    ) -> Result<String, String> {
        let bucket_names: Vec<String> =
            serde_json::from_str(&buckets_json).map_err(|e| e.to_string())?;
        let mut resolved = Vec::with_capacity(bucket_names.len());
        for bucket in bucket_names {
            if let Ok((profile, proxy)) = resolve_account_for_bucket(&account_id, &bucket) {
                resolved.push((bucket, profile, proxy));
            }
        }
        let map = run_sdk(async move {
            use futures_util::stream::{self, StreamExt};
            let pairs: Vec<(String, BucketInfo)> = stream::iter(resolved)
                .map(|(bucket, profile, proxy)| async move {
                    let driver = create_driver(profile, proxy.as_deref()).ok()?;
                    if !driver.capabilities().supports_bucket_info {
                        return None;
                    }
                    driver
                        .get_bucket_info(&bucket)
                        .await
                        .ok()
                        .flatten()
                        .map(|info| (bucket, info))
                })
                .buffer_unordered(8)
                .filter_map(|opt| async move { opt })
                .collect()
                .await;
            let mut out = HashMap::new();
            for (k, v) in pairs {
                out.insert(k, v);
            }
            Ok(out)
        })
        .await?;
        serde_json::to_string(&map).map_err(|e| e.to_string())
    }

    /// Saves CORS rules onto a bucket.
    pub async fn put_bucket_cors(
        account_id: String,
        bucket: String,
        rules_json: String,
    ) -> Result<(), String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let rules: Vec<CorsRule> = serde_json::from_str(&rules_json).map_err(|e| e.to_string())?;
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            driver.put_bucket_cors(&bucket, &rules).await
        })
        .await
    }

    /// Aborts a stale multipart upload shard cleanly.
    pub async fn abort_multipart(
        account_id: String,
        bucket: String,
        key: String,
        upload_id: String,
    ) -> Result<(), String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            driver.abort_multipart(&bucket, &key, &upload_id).await
        })
        .await
    }

    /// Unfreezes an Archive or ColdArchive object for `days`.
    pub async fn restore_object(
        account_id: String,
        bucket: String,
        key: String,
        days: u32,
    ) -> Result<(), String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            driver.restore_object(&bucket, &key, days).await
        })
        .await
    }

    /// Lists one page of objects and virtual folders.
    pub async fn list_objects_page(
        account_id: String,
        params_json: String,
    ) -> Result<String, String> {
        let params: ListObjectsParams =
            serde_json::from_str(&params_json).map_err(|e| e.to_string())?;
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &params.bucket)?;
        let page = run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            driver.list_objects(&params).await
        })
        .await?;
        serde_json::to_string(&page).map_err(|e| e.to_string())
    }

    /// Recursively indexes every object under `bucket`/`prefix`; cancellable via `cancel_full_index`.
    pub async fn full_index_bucket(
        account_id: String,
        bucket: String,
        prefix: String,
        job_id: String,
    ) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let token = CancellationToken::new();
        {
            let mut guard = INDEX_CANCELS.lock().expect("index lock");
            guard.insert(job_id.clone(), token.clone());
        }
        let job_cleanup = job_id.clone();
        let res = run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            list_all_objects(driver.as_ref(), &bucket, &prefix, &token, |_| {}).await
        })
        .await;
        {
            let mut guard = INDEX_CANCELS.lock().expect("index lock");
            guard.remove(&job_cleanup);
        }
        let items = res?;
        serde_json::to_string(&items).map_err(|e| e.to_string())
    }

    /// Cancels an active full-bucket indexing run.
    pub fn cancel_full_index(job_id: String) {
        if let Some(tok) = INDEX_CANCELS.lock().expect("index lock").get(&job_id) {
            tok.cancel();
        }
    }

    /// Reads detailed object HEAD metadata (plus object-level ACL when supported).
    pub async fn head_object(
        account_id: String,
        bucket: String,
        key: String,
    ) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let head = run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            let (head_res, acl_res) = tokio::join!(
                driver.head_object(&bucket, &key),
                driver.get_object_acl(&bucket, &key)
            );
            let mut head = head_res?;
            head.acl = acl_res.ok().flatten();
            Ok(head)
        })
        .await?;
        serde_json::to_string(&head).map_err(|e| e.to_string())
    }

    /// Batch-fetches object-level ACLs (`default` / `private` / `public-read` / `public-read-write`)
    /// concurrently (up to 60 keys per request).
    pub async fn object_acls_batch(
        account_id: String,
        bucket: String,
        keys_json: String,
    ) -> Result<String, String> {
        let keys: Vec<String> = serde_json::from_str(&keys_json).map_err(|e| e.to_string())?;
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let map = run_sdk(async move {
            use futures_util::stream::{self, StreamExt};
            let driver = std::sync::Arc::new(create_driver(profile, proxy.as_deref())?);
            let bucket = std::sync::Arc::new(bucket);
            let pairs: Vec<(String, String)> = stream::iter(keys.into_iter().take(60))
                .map(|key| {
                    let drv = std::sync::Arc::clone(&driver);
                    let bkt = std::sync::Arc::clone(&bucket);
                    async move {
                        let acl = drv.get_object_acl(&bkt, &key).await.ok().flatten()?;
                        Some((key, acl.as_header_value().to_string()))
                    }
                })
                .buffer_unordered(8)
                .filter_map(|opt| async move { opt })
                .collect()
                .await;
            let mut out = HashMap::new();
            for (k, v) in pairs {
                out.insert(k, v);
            }
            Ok(out)
        })
        .await?;
        serde_json::to_string(&map).map_err(|e| e.to_string())
    }

    /// Updates object-level ACL (`default` | `private` | `public-read` | `public-read-write`).
    pub async fn put_object_acl(
        account_id: String,
        bucket: String,
        key: String,
        acl: String,
    ) -> Result<(), String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let parsed = BucketAcl::from_wire(&acl);
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            driver.put_object_acl(&bucket, &key, &parsed).await
        })
        .await
    }

    /// Computes on-demand recursive object statistics and storage-class breakdown for `prefix` (prefers MetaQuery when active).
    pub async fn directory_stats(
        account_id: String,
        bucket: String,
        prefix: String,
    ) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let stats = run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            oss_sdk::driver::compute_directory_stats_prefer_meta_query(
                driver.as_ref(),
                &bucket,
                &prefix,
                50,
            )
            .await
        })
        .await?;
        serde_json::to_string(&stats).map_err(|e| e.to_string())
    }

    /// Streams up to `max_bytes` UTF-8 preview content for text/JSON/Markdown/YAML files.
    pub async fn read_preview_text(
        account_id: String,
        bucket: String,
        key: String,
        max_bytes: u32,
    ) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let limit = (max_bytes as usize).clamp(4096, 512 * 1024);
        run_sdk(async move {
            use futures_util::StreamExt;
            let driver = create_driver(profile, proxy.as_deref())?;
            let mut resp = driver.get_object_stream(&bucket, &key, None).await?;
            let mut buf = Vec::new();
            while let Some(chunk) = resp.stream.next().await {
                let bytes = chunk.map_err(oss_sdk::SdkError::Io)?;
                let remain = limit.saturating_sub(buf.len());
                if remain == 0 {
                    break;
                }
                let slice = &bytes[..bytes.len().min(remain)];
                buf.extend_from_slice(slice);
                if buf.len() >= limit {
                    break;
                }
            }
            Ok(String::from_utf8_lossy(&buf).into_owned())
        })
        .await
    }

    /// Creates an empty directory marker object (`<folder>/`).
    pub async fn create_folder(
        account_id: String,
        bucket: String,
        key: String,
    ) -> Result<(), String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let dir_key = if key.ends_with('/') {
            key
        } else {
            format!("{key}/")
        };
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            driver
                .put_object_body(
                    &bucket,
                    &dir_key,
                    Vec::<u8>::new().into(),
                    Some(0),
                    Some("application/x-directory"),
                )
                .await
                .map(|_| ())
        })
        .await
    }

    /// Renames or moves an object (or all keys under a folder prefix if `src_key` ends with `/`).
    pub async fn rename_or_move(
        account_id: String,
        src_bucket: String,
        src_key: String,
        dst_bucket: String,
        dst_key: String,
    ) -> Result<usize, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &src_bucket)?;
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            if src_key.ends_with('/') {
                let normalized_dst = if dst_key.ends_with('/') {
                    dst_key
                } else {
                    format!("{dst_key}/")
                };
                let cancel = CancellationToken::new();
                let mut objs =
                    list_all_objects(driver.as_ref(), &src_bucket, &src_key, &cancel, |_| {})
                        .await?;
                let mut moved = 0usize;
                let mut to_delete = Vec::new();
                for obj in objs.drain(..) {
                    let rel = obj.key.strip_prefix(&src_key).unwrap_or(&obj.key);
                    let target = format!("{normalized_dst}{rel}");
                    driver
                        .copy_object(&src_bucket, &obj.key, &dst_bucket, &target)
                        .await?;
                    to_delete.push(obj.key);
                    moved += 1;
                }
                let _ = driver
                    .put_object_body(
                        &dst_bucket,
                        &normalized_dst,
                        Vec::<u8>::new().into(),
                        Some(0),
                        Some("application/x-directory"),
                    )
                    .await;
                to_delete.push(src_key);
                driver.delete_objects(&src_bucket, &to_delete).await?;
                Ok(moved.max(1))
            } else {
                driver
                    .copy_object(&src_bucket, &src_key, &dst_bucket, &dst_key)
                    .await?;
                driver.delete_object(&src_bucket, &src_key).await?;
                Ok(1)
            }
        })
        .await
    }

    /// Deletes objects (automatically expands folder keys ending with `/` recursively).
    pub async fn delete_objects(
        account_id: String,
        bucket: String,
        keys: Vec<String>,
    ) -> Result<usize, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            let cancel = CancellationToken::new();
            let mut expanded = Vec::new();
            for key in keys {
                if key.ends_with('/') {
                    let items =
                        list_all_objects(driver.as_ref(), &bucket, &key, &cancel, |_| {}).await?;
                    for it in items {
                        expanded.push(it.key);
                    }
                    expanded.push(key);
                } else {
                    expanded.push(key);
                }
            }
            let total = expanded.len();
            driver.delete_objects(&bucket, &expanded).await?;
            Ok(total)
        })
        .await
    }

    /// Generates a signed share URL locally.
    pub fn presign_url(account_id: String, opts_json: String) -> Result<String, String> {
        let opts: PresignOptions = serde_json::from_str(&opts_json).map_err(|e| e.to_string())?;
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &opts.bucket)?;
        let driver = create_driver(profile, proxy.as_deref()).map_err(|e| e.to_string())?;
        driver.presign_url(&opts).map_err(|e| e.to_string())
    }

    /// Generates an unsigned public/custom-domain URL locally.
    pub fn public_url(account_id: String, opts_json: String) -> Result<String, String> {
        let opts: PresignOptions = serde_json::from_str(&opts_json).map_err(|e| e.to_string())?;
        let (profile, _) = resolve_account_for_bucket(&account_id, &opts.bucket)?;
        build_public_url(&profile, &opts).map_err(|e| e.to_string())
    }

    /// Returns reactive TransferQueue snapshot Signal (`JSON string`) pushed natively on change.
    pub fn transfers_signal(_cx: &mut ModuleCx) -> Signal<String> {
        let sig = global::<String>();
        sig.set(QUEUE.current_snapshot_json());
        let mut rx = QUEUE.subscribe();
        spawn(async move {
            runtime::capture_current_runtime();
            while rx.changed().await.is_ok() {
                let json = rx.borrow_and_update().clone();
                sig.set(json);
            }
        });
        sig
    }

    /// Enqueues local file or folder paths into the streaming transfer queue.
    pub async fn enqueue_uploads(
        account_id: String,
        bucket: String,
        prefix: String,
        paths: Vec<String>,
        overwrite: bool,
    ) -> Result<Vec<String>, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        QUEUE
            .enqueue_upload_paths(profile, proxy, bucket, prefix, paths, overwrite)
            .await
    }

    /// Stages base64 clipboard bytes and uploads them into the target prefix.
    pub async fn enqueue_clipboard_bytes(
        account_id: String,
        bucket: String,
        prefix: String,
        file_name: String,
        bytes_b64: String,
        overwrite: bool,
    ) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        QUEUE
            .enqueue_clipboard_bytes(
                profile, proxy, bucket, prefix, file_name, bytes_b64, overwrite,
            )
            .await
    }

    /// Enqueues a remote URL fetch-and-upload job.
    pub async fn enqueue_url_fetch(
        account_id: String,
        bucket: String,
        key: String,
        source_url: String,
    ) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        Ok(QUEUE
            .enqueue_url_fetch(profile, proxy, bucket, key, source_url)
            .await)
    }

    /// Enqueues batch downloads (`requests_json`: array of `{ key, destPath, size }`).
    pub async fn enqueue_downloads(
        account_id: String,
        bucket: String,
        requests_json: String,
    ) -> Result<Vec<String>, String> {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct DlReq {
            key: String,
            dest_path: String,
            size: u64,
        }
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let list: Vec<DlReq> = serde_json::from_str(&requests_json).map_err(|e| e.to_string())?;
        let tuples = list
            .into_iter()
            .map(|r| (r.key, r.dest_path, r.size))
            .collect();
        Ok(QUEUE
            .enqueue_downloads(profile, proxy, bucket, tuples)
            .await)
    }

    /// Pauses an active or queued transfer while retaining partial upload checkpoints.
    pub async fn pause_transfer(task_id: String) {
        QUEUE.pause_task(&task_id).await;
    }

    /// Resumes or retries a paused/failed/cancelled transfer task.
    pub async fn resume_transfer(account_id: String, task_id: String) -> Result<(), String> {
        let (profile, proxy) = resolve_account_and_proxy(&account_id)?;
        QUEUE.resume_task(&task_id, profile, proxy).await
    }

    /// Cancels a transfer permanently and removes partial chunks.
    pub async fn cancel_transfer(task_id: String) {
        QUEUE.cancel_task(&task_id).await;
    }

    /// Pauses all active and queued tasks.
    pub async fn pause_all_transfers() {
        QUEUE.pause_all().await;
    }

    /// Clears finished, failed, and cancelled items from queue list.
    pub async fn clear_finished_transfers() {
        QUEUE.clear_finished().await;
    }

    /// Computes a dry-run sync plan diff between `local_dir` and `bucket`/`remote_prefix`.
    pub async fn compute_sync_diff(
        account_id: String,
        bucket: String,
        remote_prefix: String,
        local_dir: String,
        mode: String,
    ) -> Result<String, String> {
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &bucket)?;
        let sync_mode: SyncMode = match mode.as_str() {
            "cloud_overwrite_local" => SyncMode::CloudOverwriteLocal,
            "local_overwrite_cloud" => SyncMode::LocalOverwriteCloud,
            _ => SyncMode::Merge,
        };
        let plan = run_sdk(async move {
            let driver = create_driver(profile, proxy.as_deref())?;
            let cancel = CancellationToken::new();
            compute_sync_plan(
                driver.as_ref(),
                &bucket,
                &remote_prefix,
                &PathBuf::from(local_dir),
                sync_mode,
                &cancel,
            )
            .await
        })
        .await?;
        serde_json::to_string(&plan).map_err(|e| e.to_string())
    }

    /// Executes an approved `SyncPlan` JSON, moving removed local files safely to OS Trash
    /// (`move_to_trash`) and writing logs into `cache_dir()/sync-logs/`.
    pub async fn execute_sync(account_id: String, plan_json: String) -> Result<String, String> {
        let plan: SyncPlan = serde_json::from_str(&plan_json).map_err(|e| e.to_string())?;
        let (profile, proxy) = resolve_account_for_bucket(&account_id, &plan.bucket)?;
        let log_dir = app_cache_dir().join("sync-logs");

        let cancel = CancellationToken::new();
        *SYNC_CANCEL.lock().expect("sync cancel lock") = Some(cancel.clone());

        let (trash_tx, mut trash_rx) =
            mpsc::unbounded_channel::<(PathBuf, oneshot::Sender<Result<(), String>>)>();
        let trash_hook: TrashHook = Arc::new(move |p| {
            let (tx, rx) = oneshot::channel();
            trash_tx
                .send((p.to_path_buf(), tx))
                .map_err(|_| oss_sdk::SdkError::Cancelled)?;
            match rx.blocking_recv() {
                Ok(Ok(())) => Ok(()),
                Ok(Err(e)) => Err(oss_sdk::SdkError::InvalidConfig(e)),
                Err(_) => Err(oss_sdk::SdkError::Cancelled),
            }
        });

        let mut task_fut = Box::pin(run_sdk(async move {
            let driver: Arc<dyn StorageDriver> =
                Arc::from(create_driver(profile, proxy.as_deref())?);
            execute_sync_plan(driver, &plan, &log_dir, trash_hook, cancel, None).await
        }));

        let report = loop {
            tokio::select! {
                res = &mut task_fut => break res?,
                Some((path, reply)) = trash_rx.recv() => {
                    let trash_res = move_to_trash(&path).await.map(|_| ());
                    let _ = reply.send(trash_res);
                }
            }
        };

        *SYNC_CANCEL.lock().expect("sync cancel lock") = None;
        serde_json::to_string(&report).map_err(|e| e.to_string())
    }

    /// Cancels an active sync execution.
    pub fn cancel_sync() {
        if let Some(tok) = SYNC_CANCEL.lock().expect("sync cancel lock").as_ref() {
            tok.cancel();
        }
    }

    /// Opens a native OS file picker and returns selected local file paths (`null` if cancelled).
    pub async fn pick_files(
        multiple: bool,
        title: Option<String>,
    ) -> Result<Option<Vec<String>>, String> {
        let mut dialog = file_dialog();
        if let Some(t) = title {
            dialog = dialog.title(t);
        }
        let picked = if multiple {
            let list = dialog.open_files().await?;
            if list.is_empty() { None } else { Some(list) }
        } else {
            dialog.open_file().await?.map(|p| vec![p])
        };
        Ok(picked.map(|list| {
            list.into_iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect()
        }))
    }

    /// Opens a native OS folder picker and returns selected folder paths (`null` if cancelled).
    pub async fn pick_folders(
        multiple: bool,
        title: Option<String>,
    ) -> Result<Option<Vec<String>>, String> {
        let mut dialog = file_dialog();
        if let Some(t) = title {
            dialog = dialog.title(t);
        }
        let picked = if multiple {
            let list = dialog.open_folders().await?;
            if list.is_empty() { None } else { Some(list) }
        } else {
            dialog.open_folder().await?.map(|p| vec![p])
        };
        Ok(picked.map(|list| {
            list.into_iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect()
        }))
    }

    /// Opens a native OS save-file dialog (`null` if cancelled).
    pub async fn pick_save_file(
        default_name: String,
        title: Option<String>,
    ) -> Result<Option<String>, String> {
        let mut dialog = file_dialog().file_name(default_name);
        if let Some(t) = title {
            dialog = dialog.title(t);
        }
        let path = dialog.save_file().await?;
        Ok(path.map(|p| p.to_string_lossy().into_owned()))
    }

    /// Reveals a local file or folder in Finder / file manager.
    pub fn reveal_local_path(path: String, _cx: &mut ModuleCx) {
        spawn(async move {
            let _ = reveal_path(&path).await;
        });
    }

    /// Opens a local file with its default application.
    pub fn open_local_path(path: String, _cx: &mut ModuleCx) {
        spawn(async move {
            let _ = open_path(&path).await;
        });
    }

    /// Writes UTF-8 text content cleanly to a user-chosen export file path.
    pub fn write_text_file(path: String, content: String) -> Result<(), String> {
        std::fs::write(&path, content).map_err(|e| e.to_string())
    }

    /// Reads a local UTF-8 text file.
    pub fn read_text_file(path: String) -> Result<String, String> {
        std::fs::read_to_string(&path).map_err(|e| e.to_string())
    }
}

fn resolve_account_and_proxy(account_id: &str) -> Result<(AccountProfile, Option<String>), String> {
    let guard = STATE.lock().expect("state lock");
    let proxy = if guard.settings.global_proxy.trim().is_empty() {
        None
    } else {
        Some(guard.settings.global_proxy.clone())
    };
    let acc = guard
        .accounts
        .iter()
        .find(|a| a.uuid == account_id)
        .cloned()
        .ok_or_else(|| format!("Account `{account_id}` not found"))?;
    Ok((acc, proxy))
}

fn resolve_account_for_bucket(
    account_id: &str,
    bucket: &str,
) -> Result<(AccountProfile, Option<String>), String> {
    let (acc, proxy) = resolve_account_and_proxy(account_id)?;
    if acc.endpoint.is_some() {
        return Ok((acc, proxy));
    }
    if let Ok(reg_map) = BUCKET_REGIONS.lock()
        && let Some(region_hint) = reg_map.get(&(account_id.to_string(), bucket.to_string()))
    {
        return Ok((acc.with_bucket_region(region_hint), proxy));
    }
    if let Some(scoped) = acc
        .effective_scoped_buckets()
        .into_iter()
        .find(|s| s.bucket == bucket)
        && let Some(region_hint) = scoped.region.as_deref()
    {
        return Ok((acc.with_bucket_region(region_hint), proxy));
    }
    Ok((acc, proxy))
}
