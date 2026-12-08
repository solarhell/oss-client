use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;
use walkdir::WalkDir;

use crate::crc64::md5_hex;
use crate::driver::{StorageDriver, list_all_objects};
use crate::error::{SdkError, SdkResult};
use crate::model::ObjectItem;
use crate::transfer::{NoopObserver, StopMode, UploadOptions, download_file, upload_file};

/// Three-mode directory synchronization policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncMode {
    /// Two-way merge: uploads missing/newer local files and downloads missing/newer remote objects.
    Merge,
    /// Cloud authoritative: mirrors cloud state onto local directory; extra local files move to OS Trash.
    CloudOverwriteLocal,
    /// Local authoritative: mirrors local directory onto bucket prefix; extra remote objects are deleted.
    LocalOverwriteCloud,
}

/// Planned action type computed for a single relative path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncActionKind {
    /// Upload local file to cloud key.
    Upload,
    /// Download remote object to local file.
    Download,
    /// Move extra local file to OS Trash (`CloudOverwriteLocal`).
    LocalTrash,
    /// Permanently delete extra cloud object (`LocalOverwriteCloud`).
    RemoteDelete,
    /// Matched already on both sides.
    Unchanged,
}

/// Single entry inside a sync diff preview.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncDiffItem {
    /// Relative path using `/` separators.
    pub relative_path: String,
    /// Full remote object key.
    pub remote_key: String,
    /// Full local filesystem path.
    pub local_path: PathBuf,
    /// Planned action.
    pub kind: SyncActionKind,
    /// Expected transfer byte size (0 for delete/trash/unchanged).
    pub bytes: u64,
    /// Reason string for UI explanation.
    pub reason: String,
}

/// Previewable sync diff summary returned before touching files.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncPlan {
    /// Bucket name.
    pub bucket: String,
    /// Normalized remote prefix (`""` or ending with `/`).
    pub remote_prefix: String,
    /// Local root folder path.
    pub local_dir: PathBuf,
    /// Chosen sync strategy.
    pub mode: SyncMode,
    /// Actionable changes (`Upload`, `Download`, `LocalTrash`, `RemoteDelete`).
    pub items: Vec<SyncDiffItem>,
    /// Count of uploads.
    pub upload_count: usize,
    /// Count of downloads.
    pub download_count: usize,
    /// Count of local files to trash.
    pub local_trash_count: usize,
    /// Count of remote objects to delete.
    pub remote_delete_count: usize,
    /// Count of unchanged files.
    pub unchanged_count: usize,
    /// Estimated total bytes to transfer.
    pub transfer_bytes: u64,
}

/// Execution report returned after applying a `SyncPlan`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncReport {
    /// Number of operations applied cleanly.
    pub succeeded: usize,
    /// Detailed errors for operations that failed.
    pub failed: Vec<String>,
    /// Absolute path to persisted UTF-8 sync log in `cache_dir()`.
    pub log_path: PathBuf,
}

/// Progress callback invoked after each item in a sync run completes.
pub type SyncProgressHook = Arc<dyn Fn(usize, usize, &str) + Send + Sync>;

/// Platform hook for safely trashing removed local files (`nsh_core::prelude::move_to_trash` in native app).
pub type TrashHook = Arc<dyn Fn(&Path) -> SdkResult<()> + Send + Sync>;

#[derive(Debug, Clone)]
struct LocalFileMeta {
    rel_path: String,
    full_path: PathBuf,
    size: u64,
    mtime_ms: i64,
}

/// Computes a side-effect-free `SyncPlan` comparing `local_dir` against `bucket`/`remote_prefix`.
pub async fn compute_sync_plan(
    driver: &dyn StorageDriver,
    bucket: &str,
    remote_prefix: &str,
    local_dir: &Path,
    mode: SyncMode,
    cancel: &CancellationToken,
) -> SdkResult<SyncPlan> {
    if !local_dir.exists() || !local_dir.is_dir() {
        return Err(SdkError::InvalidConfig(format!(
            "Local directory does not exist: {}",
            local_dir.display()
        )));
    }

    let normalized_prefix = normalize_prefix(remote_prefix);
    let local_files = scan_local_files(local_dir)?;
    let remote_objs = list_all_objects(driver, bucket, &normalized_prefix, cancel, |_| {}).await?;

    let mut local_map: BTreeMap<String, LocalFileMeta> = BTreeMap::new();
    for f in local_files {
        local_map.insert(f.rel_path.clone(), f);
    }

    let mut remote_map: BTreeMap<String, ObjectItem> = BTreeMap::new();
    for obj in remote_objs {
        if let Some(rel) = obj.key.strip_prefix(&normalized_prefix)
            && !rel.is_empty()
            && !rel.ends_with('/')
        {
            remote_map.insert(rel.to_string(), obj);
        }
    }

    let mut all_paths: BTreeSet<String> = BTreeSet::new();
    all_paths.extend(local_map.keys().cloned());
    all_paths.extend(remote_map.keys().cloned());

    let mut plan = SyncPlan {
        bucket: bucket.to_string(),
        remote_prefix: normalized_prefix.clone(),
        local_dir: local_dir.to_path_buf(),
        mode,
        items: Vec::new(),
        upload_count: 0,
        download_count: 0,
        local_trash_count: 0,
        remote_delete_count: 0,
        unchanged_count: 0,
        transfer_bytes: 0,
    };

    for rel in all_paths {
        let local = local_map.get(&rel);
        let remote = remote_map.get(&rel);
        let remote_key = format!("{normalized_prefix}{rel}");
        let local_path = local
            .map(|l| l.full_path.clone())
            .unwrap_or_else(|| local_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR)));

        match (local, remote) {
            (Some(l), None) => match mode {
                SyncMode::Merge | SyncMode::LocalOverwriteCloud => {
                    plan.upload_count += 1;
                    plan.transfer_bytes += l.size;
                    plan.items.push(SyncDiffItem {
                        relative_path: rel,
                        remote_key,
                        local_path,
                        kind: SyncActionKind::Upload,
                        bytes: l.size,
                        reason: "Missing on cloud".to_string(),
                    });
                }
                SyncMode::CloudOverwriteLocal => {
                    plan.local_trash_count += 1;
                    plan.items.push(SyncDiffItem {
                        relative_path: rel,
                        remote_key,
                        local_path,
                        kind: SyncActionKind::LocalTrash,
                        bytes: 0,
                        reason: "Not present in authoritative cloud prefix".to_string(),
                    });
                }
            },
            (None, Some(r)) => match mode {
                SyncMode::Merge | SyncMode::CloudOverwriteLocal => {
                    plan.download_count += 1;
                    plan.transfer_bytes += r.size;
                    plan.items.push(SyncDiffItem {
                        relative_path: rel,
                        remote_key,
                        local_path,
                        kind: SyncActionKind::Download,
                        bytes: r.size,
                        reason: "Missing locally".to_string(),
                    });
                }
                SyncMode::LocalOverwriteCloud => {
                    plan.remote_delete_count += 1;
                    plan.items.push(SyncDiffItem {
                        relative_path: rel,
                        remote_key,
                        local_path,
                        kind: SyncActionKind::RemoteDelete,
                        bytes: 0,
                        reason: "Not present in authoritative local folder".to_string(),
                    });
                }
            },
            (Some(l), Some(r)) => {
                let same_content = files_match(l, r);
                if same_content {
                    plan.unchanged_count += 1;
                    continue;
                }

                let action = match mode {
                    SyncMode::LocalOverwriteCloud => Some((
                        SyncActionKind::Upload,
                        l.size,
                        "Differs from authoritative local copy".to_string(),
                    )),
                    SyncMode::CloudOverwriteLocal => Some((
                        SyncActionKind::Download,
                        r.size,
                        "Differs from authoritative cloud object".to_string(),
                    )),
                    SyncMode::Merge => {
                        let remote_ms = r.last_modified_ms.unwrap_or(0);
                        if l.mtime_ms >= remote_ms {
                            Some((
                                SyncActionKind::Upload,
                                l.size,
                                "Local copy is newer".to_string(),
                            ))
                        } else {
                            Some((
                                SyncActionKind::Download,
                                r.size,
                                "Cloud object is newer".to_string(),
                            ))
                        }
                    }
                };

                if let Some((kind, bytes, reason)) = action {
                    match kind {
                        SyncActionKind::Upload => {
                            plan.upload_count += 1;
                            plan.transfer_bytes += bytes;
                        }
                        SyncActionKind::Download => {
                            plan.download_count += 1;
                            plan.transfer_bytes += bytes;
                        }
                        _ => {}
                    }
                    plan.items.push(SyncDiffItem {
                        relative_path: rel,
                        remote_key,
                        local_path,
                        kind,
                        bytes,
                        reason,
                    });
                }
            }
            (None, None) => {}
        }
    }

    Ok(plan)
}

/// Applies an approved `SyncPlan` and writes a structured audit log under `log_dir`.
pub async fn execute_sync_plan(
    driver: Arc<dyn StorageDriver>,
    plan: &SyncPlan,
    log_dir: &Path,
    trash_hook: TrashHook,
    cancel: CancellationToken,
    on_progress: Option<SyncProgressHook>,
) -> SdkResult<SyncReport> {
    tokio::fs::create_dir_all(log_dir).await?;
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let log_path = log_dir.join(format!("sync-{ts}.log"));

    let mut log_lines = vec![
        format!(
            "=== OSS Client Sync Run @ {} ===",
            chrono::Local::now().to_rfc3339()
        ),
        format!(
            "Mode: {:?} | Bucket: {} | Prefix: '{}' | Local: {}",
            plan.mode,
            plan.bucket,
            plan.remote_prefix,
            plan.local_dir.display()
        ),
        format!(
            "Summary: +{} upload, ↓{} download, 🗑{} local-trash, ×{} remote-delete, ={} unchanged",
            plan.upload_count,
            plan.download_count,
            plan.local_trash_count,
            plan.remote_delete_count,
            plan.unchanged_count
        ),
    ];

    let mut succeeded = 0usize;
    let mut failed: Vec<String> = Vec::new();
    let total = plan.items.len();
    let mut remote_deletes: Vec<String> = Vec::new();

    for (idx, item) in plan.items.iter().enumerate() {
        if cancel.is_cancelled() {
            log_lines.push("ABORTED by user cancellation".to_string());
            tokio::fs::write(&log_path, log_lines.join("\n")).await?;
            return Err(SdkError::Cancelled);
        }

        if let Some(ref cb) = on_progress {
            cb(idx + 1, total, &item.relative_path);
        }

        match item.kind {
            SyncActionKind::Upload => {
                let res = upload_file(
                    Arc::clone(&driver),
                    UploadOptions {
                        bucket: plan.bucket.clone(),
                        key: item.remote_key.clone(),
                        local_path: item.local_path.clone(),
                        overwrite: true,
                        ..Default::default()
                    },
                    cancel.clone(),
                    Arc::new(Mutex::new(StopMode::Cancel)),
                    Arc::new(NoopObserver),
                )
                .await;
                match res {
                    Ok(_) => {
                        succeeded += 1;
                        log_lines.push(format!("[OK]   UPLOAD  {}", item.remote_key));
                    }
                    Err(e) if e.is_cancelled() => {
                        log_lines.push("ABORTED during upload".to_string());
                        let _ = tokio::fs::write(&log_path, log_lines.join("\n")).await;
                        return Err(SdkError::Cancelled);
                    }
                    Err(e) => {
                        let msg = format!("UPLOAD {} -> {e}", item.relative_path);
                        log_lines.push(format!("[ERR]  {msg}"));
                        failed.push(msg);
                    }
                }
            }
            SyncActionKind::Download => {
                let res = download_file(
                    Arc::clone(&driver),
                    &plan.bucket,
                    &item.remote_key,
                    &item.local_path,
                    Some(item.bytes),
                    cancel.clone(),
                    Arc::new(Mutex::new(StopMode::Cancel)),
                    Arc::new(NoopObserver),
                )
                .await;
                match res {
                    Ok(_) => {
                        succeeded += 1;
                        log_lines.push(format!("[OK]   DOWN    {}", item.local_path.display()));
                    }
                    Err(e) if e.is_cancelled() => {
                        log_lines.push("ABORTED during download".to_string());
                        let _ = tokio::fs::write(&log_path, log_lines.join("\n")).await;
                        return Err(SdkError::Cancelled);
                    }
                    Err(e) => {
                        let msg = format!("DOWNLOAD {} -> {e}", item.relative_path);
                        log_lines.push(format!("[ERR]  {msg}"));
                        failed.push(msg);
                    }
                }
            }
            SyncActionKind::LocalTrash => {
                let hook = Arc::clone(&trash_hook);
                let target = item.local_path.clone();
                let res = tokio::task::spawn_blocking(move || hook(&target))
                    .await
                    .map_err(|e| SdkError::InvalidConfig(e.to_string()))?;
                match res {
                    Ok(()) => {
                        succeeded += 1;
                        log_lines.push(format!("[OK]   TRASH   {}", item.local_path.display()));
                    }
                    Err(e) => {
                        let msg = format!("TRASH {} -> {e}", item.relative_path);
                        log_lines.push(format!("[ERR]  {msg}"));
                        failed.push(msg);
                    }
                }
            }
            SyncActionKind::RemoteDelete => {
                remote_deletes.push(item.remote_key.clone());
            }
            SyncActionKind::Unchanged => {}
        }
    }

    if !remote_deletes.is_empty() {
        match driver.delete_objects(&plan.bucket, &remote_deletes).await {
            Ok(()) => {
                succeeded += remote_deletes.len();
                for k in remote_deletes {
                    log_lines.push(format!("[OK]   DELETE  {k}"));
                }
            }
            Err(e) => {
                let msg = format!("REMOTE_DELETE batch ({} keys) -> {e}", remote_deletes.len());
                log_lines.push(format!("[ERR]  {msg}"));
                failed.push(msg);
            }
        }
    }

    tokio::fs::write(&log_path, log_lines.join("\n")).await?;

    Ok(SyncReport {
        succeeded,
        failed,
        log_path,
    })
}

fn normalize_prefix(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('/');
    if trimmed.is_empty() {
        String::new()
    } else if trimmed.ends_with('/') {
        trimmed.to_string()
    } else {
        format!("{trimmed}/")
    }
}

fn scan_local_files(root: &Path) -> SdkResult<Vec<LocalFileMeta>> {
    let mut out = Vec::new();
    for entry in WalkDir::new(root).follow_links(false) {
        let entry = entry.map_err(|e| SdkError::InvalidConfig(e.to_string()))?;
        if entry.file_type().is_dir() {
            continue;
        }
        let path = entry.path();
        if let Some(name) = path.file_name().and_then(|s| s.to_str())
            && (name == ".DS_Store"
                || name == "Thumbs.db"
                || name.ends_with(".part")
                || path.components().any(|c| c.as_os_str() == ".git"))
        {
            continue;
        }

        let rel = path
            .strip_prefix(root)
            .map_err(|e| SdkError::InvalidConfig(e.to_string()))?
            .to_string_lossy()
            .replace(std::path::MAIN_SEPARATOR, "/");
        let meta = entry
            .metadata()
            .map_err(|e| SdkError::InvalidConfig(e.to_string()))?;
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(LocalFileMeta {
            rel_path: rel,
            full_path: path.to_path_buf(),
            size: meta.len(),
            mtime_ms,
        });
    }
    Ok(out)
}

fn files_match(local: &LocalFileMeta, remote: &ObjectItem) -> bool {
    if local.size != remote.size {
        return false;
    }
    // Single-part ETag is exact 32 hex chars (MD5): verify bytes for <= 16 MiB files when available.
    if let Some(ref etag) = remote.etag
        && etag.len() == 32
        && !etag.contains('-')
        && local.size <= 16 * 1024 * 1024
        && let Ok(bytes) = std::fs::read(&local.full_path)
    {
        return md5_hex(&bytes).eq_ignore_ascii_case(etag);
    }
    // Fallback when multipart ETag (contains `-`) or huge file: treat same size as unchanged if within 2s clock skew or older.
    match remote.last_modified_ms {
        Some(rms) => (local.mtime_ms - rms).abs() <= 2000 || local.mtime_ms <= rms,
        None => true,
    }
}
