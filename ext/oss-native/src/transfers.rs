use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use oss_sdk::driver::{StorageDriver, create_driver};
use oss_sdk::model::AccountProfile;
use oss_sdk::transfer::{
    MultipartCheckpoint, StopMode, TransferObserver, TransferProgress, UploadOptions,
    download_file, fetch_remote_url_to_bucket, upload_file,
};
use serde::Serialize;
use tokio::sync::{Mutex as AsyncMutex, Semaphore, watch};
use tokio_util::sync::CancellationToken;

use crate::runtime::{capture_current_runtime, spawn_bg, spawn_blocking_bg};
use crate::storage::{
    TransferTaskRecord, app_cache_dir, load_persisted_transfers, save_persisted_transfers,
};

#[derive(Debug, Serialize)]
pub struct TransferQueueSnapshot {
    pub tasks: Vec<TransferTaskRecord>,
    pub active_count: usize,
    pub queued_count: usize,
    pub completed_count: usize,
    pub failed_count: usize,
}

struct LiveHandle {
    cancel: CancellationToken,
    stop_mode: Arc<AsyncMutex<StopMode>>,
}

/// Manages concurrent transfers, pause/resume checkpoints, and snapshot streaming to TSX.
pub struct TransferQueueEngine {
    tasks: Mutex<Vec<TransferTaskRecord>>,
    handles: Mutex<HashMap<String, LiveHandle>>,
    concurrency: Arc<Semaphore>,
    snapshot_tx: watch::Sender<String>,
    snapshot_rx: watch::Receiver<String>,
    persist_enabled: bool,
    persist_lock: Arc<Mutex<()>>,
}

impl TransferQueueEngine {
    /// Initializes transfer queue engine from persisted disk tasks.
    pub fn new() -> Arc<Self> {
        let initial = load_persisted_transfers();
        Self::with_tasks(initial, true)
    }

    #[cfg(test)]
    fn new_in_memory() -> Arc<Self> {
        Self::with_tasks(Vec::new(), false)
    }

    fn with_tasks(initial: Vec<TransferTaskRecord>, persist_enabled: bool) -> Arc<Self> {
        let initial_json = serialize_snapshot(&initial);
        let (snapshot_tx, snapshot_rx) = watch::channel(initial_json);
        Arc::new(Self {
            tasks: Mutex::new(initial),
            handles: Mutex::new(HashMap::new()),
            concurrency: Arc::new(Semaphore::new(3)),
            snapshot_tx,
            snapshot_rx,
            persist_enabled,
            persist_lock: Arc::new(Mutex::new(())),
        })
    }

    /// Subscribes to latest JSON snapshot changes for updating NSH reactive Signal.
    pub fn subscribe(&self) -> watch::Receiver<String> {
        self.snapshot_rx.clone()
    }

    /// Returns immediate serialized snapshot JSON.
    pub fn current_snapshot_json(&self) -> String {
        self.snapshot_rx.borrow().clone()
    }

    fn emit_and_persist(&self, persist: bool) {
        let tasks = self.tasks.lock().expect("tasks lock").clone();
        let json = serialize_snapshot(&tasks);
        let _ = self.snapshot_tx.send(json);
        if persist && self.persist_enabled {
            let lock = Arc::clone(&self.persist_lock);
            drop(spawn_blocking_bg(move || {
                let _g = lock.lock().expect("persist lock");
                let _ = save_persisted_transfers(&tasks);
            }));
        }
    }

    async fn emit_and_persist_awaited(&self) {
        let tasks = self.tasks.lock().expect("tasks lock").clone();
        let json = serialize_snapshot(&tasks);
        let _ = self.snapshot_tx.send(json);
        if self.persist_enabled {
            let lock = Arc::clone(&self.persist_lock);
            let _ = spawn_blocking_bg(move || {
                let _g = lock.lock().expect("persist lock");
                let _ = save_persisted_transfers(&tasks);
            })
            .await;
        }
    }

    /// Enqueues local file or folder uploads cleanly (expanding subdirectories off the UI thread).
    #[allow(clippy::too_many_arguments)]
    pub async fn enqueue_upload_paths(
        self: &Arc<Self>,
        profile: AccountProfile,
        global_proxy: Option<String>,
        bucket: String,
        prefix: String,
        paths: Vec<String>,
        overwrite: bool,
    ) -> Result<Vec<String>, String> {
        capture_current_runtime();
        let norm_prefix = normalize_prefix(&prefix);
        let expanded = spawn_blocking_bg(move || expand_local_paths(&paths, &norm_prefix))
            .await
            .map_err(|e| format!("Failed scanning upload paths: {e}"))?;

        let mut created_ids = Vec::new();
        let now = now_ms();
        let mut new_tasks = Vec::new();
        for (local_path, remote_key, total_bytes) in expanded {
            let id = uuid::Uuid::new_v4().to_string();
            let file_name = local_path
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| remote_key.clone());
            new_tasks.push(TransferTaskRecord {
                id: id.clone(),
                kind: "upload".to_string(),
                status: "queued".to_string(),
                account_id: profile.uuid.clone(),
                bucket: bucket.clone(),
                key: remote_key,
                file_name,
                local_path: Some(local_path.to_string_lossy().into_owned()),
                source_url: None,
                overwrite,
                transferred_bytes: 0,
                total_bytes,
                speed_bps: 0,
                error: None,
                checkpoint: None,
                created_at_ms: now,
                updated_at_ms: now,
            });
            created_ids.push(id);
        }

        {
            let mut guard = self.tasks.lock().expect("tasks lock");
            for t in new_tasks.into_iter().rev() {
                guard.insert(0, t);
            }
        }
        self.emit_and_persist_awaited().await;

        for id in &created_ids {
            self.spawn_worker(id.clone(), profile.clone(), global_proxy.clone());
        }
        Ok(created_ids)
    }

    /// Stages base64 clipboard bytes off the UI thread and enqueues upload.
    #[allow(clippy::too_many_arguments)]
    pub async fn enqueue_clipboard_bytes(
        self: &Arc<Self>,
        profile: AccountProfile,
        global_proxy: Option<String>,
        bucket: String,
        prefix: String,
        file_name: String,
        bytes_b64: String,
        overwrite: bool,
    ) -> Result<String, String> {
        capture_current_runtime();
        let file_name_disk = file_name.clone();
        let (staged_path, total_bytes) =
            spawn_blocking_bg(move || -> Result<(PathBuf, u64), String> {
                use base64::Engine;
                let cleaned = bytes_b64
                    .split_once(',')
                    .map(|(_, b)| b)
                    .unwrap_or(&bytes_b64);
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(cleaned)
                    .map_err(|e| format!("Invalid clipboard image data: {e}"))?;
                let staging_dir = app_cache_dir().join("paste-staging");
                std::fs::create_dir_all(&staging_dir).map_err(|e| e.to_string())?;
                let unique_name = format!("{}_{}", uuid::Uuid::new_v4(), file_name_disk);
                let staged_path = staging_dir.join(unique_name);
                std::fs::write(&staged_path, &bytes).map_err(|e| e.to_string())?;
                Ok((staged_path, bytes.len() as u64))
            })
            .await
            .map_err(|e| format!("Failed staging clipboard data: {e}"))??;

        let norm_prefix = normalize_prefix(&prefix);
        let remote_key = format!("{norm_prefix}{file_name}");
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();
        let rec = TransferTaskRecord {
            id: id.clone(),
            kind: "upload".to_string(),
            status: "queued".to_string(),
            account_id: profile.uuid.clone(),
            bucket,
            key: remote_key,
            file_name,
            local_path: Some(staged_path.to_string_lossy().into_owned()),
            source_url: None,
            overwrite,
            transferred_bytes: 0,
            total_bytes,
            speed_bps: 0,
            error: None,
            checkpoint: None,
            created_at_ms: now,
            updated_at_ms: now,
        };

        {
            let mut guard = self.tasks.lock().expect("tasks lock");
            guard.insert(0, rec);
        }
        self.emit_and_persist_awaited().await;
        self.spawn_worker(id.clone(), profile, global_proxy);
        Ok(id)
    }

    /// Enqueues remote HTTP(S) URL fetch-and-upload pipeline.
    pub async fn enqueue_url_fetch(
        self: &Arc<Self>,
        profile: AccountProfile,
        global_proxy: Option<String>,
        bucket: String,
        key: String,
        source_url: String,
    ) -> String {
        capture_current_runtime();
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();
        let file_name = key
            .rsplit('/')
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or(&key)
            .to_string();
        let rec = TransferTaskRecord {
            id: id.clone(),
            kind: "fetch".to_string(),
            status: "queued".to_string(),
            account_id: profile.uuid.clone(),
            bucket,
            key,
            file_name,
            local_path: None,
            source_url: Some(source_url),
            overwrite: true,
            transferred_bytes: 0,
            total_bytes: 0,
            speed_bps: 0,
            error: None,
            checkpoint: None,
            created_at_ms: now,
            updated_at_ms: now,
        };
        {
            let mut guard = self.tasks.lock().expect("tasks lock");
            guard.insert(0, rec);
        }
        self.emit_and_persist_awaited().await;
        self.spawn_worker(id.clone(), profile, global_proxy);
        id
    }

    /// Enqueues file downloads to local destination paths.
    pub async fn enqueue_downloads(
        self: &Arc<Self>,
        profile: AccountProfile,
        global_proxy: Option<String>,
        bucket: String,
        items: Vec<(String, String, u64)>,
    ) -> Vec<String> {
        capture_current_runtime();
        let mut ids = Vec::with_capacity(items.len());
        let now = now_ms();
        let mut recs = Vec::with_capacity(items.len());
        for (key, local_dest, size) in items {
            let id = uuid::Uuid::new_v4().to_string();
            let file_name = key
                .rsplit('/')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or(&key)
                .to_string();
            recs.push(TransferTaskRecord {
                id: id.clone(),
                kind: "download".to_string(),
                status: "queued".to_string(),
                account_id: profile.uuid.clone(),
                bucket: bucket.clone(),
                key,
                file_name,
                local_path: Some(local_dest),
                source_url: None,
                overwrite: true,
                transferred_bytes: 0,
                total_bytes: size,
                speed_bps: 0,
                error: None,
                checkpoint: None,
                created_at_ms: now,
                updated_at_ms: now,
            });
            ids.push(id);
        }

        {
            let mut guard = self.tasks.lock().expect("tasks lock");
            for rec in recs.into_iter().rev() {
                guard.insert(0, rec);
            }
        }
        self.emit_and_persist_awaited().await;
        for id in &ids {
            self.spawn_worker(id.clone(), profile.clone(), global_proxy.clone());
        }
        ids
    }

    /// Pauses an active or queued transfer while preserving checkpoints / `.part` file.
    pub async fn pause_task(self: &Arc<Self>, id: &str) {
        self.stop_task(id, StopMode::Pause).await;
    }

    /// Cancels a transfer permanently and deletes partial state.
    pub async fn cancel_task(self: &Arc<Self>, id: &str) {
        self.stop_task(id, StopMode::Cancel).await;
    }

    async fn stop_task(self: &Arc<Self>, id: &str, mode: StopMode) {
        capture_current_runtime();
        let handle_pair = {
            let handles = self.handles.lock().expect("handles lock");
            handles
                .get(id)
                .map(|h| (h.cancel.clone(), Arc::clone(&h.stop_mode)))
        };
        if let Some((cancel, stop_mode)) = handle_pair {
            *stop_mode.lock().await = mode;
            cancel.cancel();
        } else {
            // Task queued or already stopped: transition directly.
            {
                let mut guard = self.tasks.lock().expect("tasks lock");
                if let Some(t) = guard.iter_mut().find(|t| t.id == id)
                    && (t.status == "queued" || t.status == "paused")
                {
                    t.status = match mode {
                        StopMode::Pause => "paused".to_string(),
                        StopMode::Cancel => "cancelled".to_string(),
                    };
                    t.speed_bps = 0;
                    t.updated_at_ms = now_ms();
                }
            }
            self.emit_and_persist_awaited().await;
        }
    }

    /// Resumes or retries a paused, failed, or cancelled transfer task.
    pub async fn resume_task(
        self: &Arc<Self>,
        id: &str,
        profile: AccountProfile,
        global_proxy: Option<String>,
    ) -> Result<(), String> {
        capture_current_runtime();
        let should_spawn = {
            let mut guard = self.tasks.lock().expect("tasks lock");
            let Some(t) = guard.iter_mut().find(|t| t.id == id) else {
                return Err(format!("Transfer task `{id}` not found"));
            };
            if t.status == "running" || t.status == "queued" || t.status == "completed" {
                return Ok(());
            }
            t.status = "queued".to_string();
            t.error = None;
            t.speed_bps = 0;
            t.updated_at_ms = now_ms();
            true
        };
        if should_spawn {
            self.emit_and_persist_awaited().await;
            self.spawn_worker(id.to_string(), profile, global_proxy);
        }
        Ok(())
    }

    /// Pauses all currently running or queued tasks.
    pub async fn pause_all(self: &Arc<Self>) {
        let ids: Vec<String> = {
            let guard = self.tasks.lock().expect("tasks lock");
            guard
                .iter()
                .filter(|t| t.status == "running" || t.status == "queued")
                .map(|t| t.id.clone())
                .collect()
        };
        for id in ids {
            self.pause_task(&id).await;
        }
    }

    /// Removes completed, failed, and cancelled items from queue list.
    pub async fn clear_finished(self: &Arc<Self>) {
        {
            let mut guard = self.tasks.lock().expect("tasks lock");
            guard.retain(|t| t.status == "running" || t.status == "queued" || t.status == "paused");
        }
        self.emit_and_persist_awaited().await;
    }

    fn spawn_worker(
        self: &Arc<Self>,
        task_id: String,
        profile: AccountProfile,
        global_proxy: Option<String>,
    ) {
        let engine = Arc::clone(self);
        let cancel = CancellationToken::new();
        let stop_mode = Arc::new(AsyncMutex::new(StopMode::Pause));

        {
            let mut handles = self.handles.lock().expect("handles lock");
            handles.insert(
                task_id.clone(),
                LiveHandle {
                    cancel: cancel.clone(),
                    stop_mode: Arc::clone(&stop_mode),
                },
            );
        }

        spawn_bg(async move {
            let permit = tokio::select! {
                p = Arc::clone(&engine.concurrency).acquire_owned() => p.ok(),
                _ = cancel.cancelled() => None,
            };

            let Some(_permit) = permit else {
                let mode = *stop_mode.lock().await;
                engine.finish_cancelled(&task_id, mode);
                return;
            };

            let task_snapshot = {
                let mut guard = engine.tasks.lock().expect("tasks lock");
                let Some(t) = guard.iter_mut().find(|t| t.id == task_id) else {
                    return;
                };
                t.status = "running".to_string();
                t.updated_at_ms = now_ms();
                t.clone()
            };
            engine.emit_and_persist(false);

            let driver_res = create_driver(profile.clone(), global_proxy.as_deref());
            let driver: Arc<dyn StorageDriver> = match driver_res {
                Ok(d) => Arc::from(d),
                Err(e) => {
                    engine.finish_failed(&task_id, e.to_string());
                    return;
                }
            };

            let observer = Arc::new(EngineTaskObserver {
                task_id: task_id.clone(),
                engine: Arc::clone(&engine),
            });

            let result: Result<(), oss_sdk::SdkError> = match task_snapshot.kind.as_str() {
                "upload" => {
                    let local_path = PathBuf::from(task_snapshot.local_path.unwrap_or_default());
                    upload_file(
                        driver,
                        UploadOptions {
                            bucket: task_snapshot.bucket.clone(),
                            key: task_snapshot.key.clone(),
                            local_path,
                            overwrite: task_snapshot.overwrite,
                            checkpoint: task_snapshot.checkpoint,
                            ..Default::default()
                        },
                        cancel.clone(),
                        Arc::clone(&stop_mode),
                        observer,
                    )
                    .await
                    .map(|_| ())
                }
                "download" => {
                    let dest = PathBuf::from(task_snapshot.local_path.unwrap_or_default());
                    download_file(
                        driver,
                        &task_snapshot.bucket,
                        &task_snapshot.key,
                        &dest,
                        if task_snapshot.total_bytes > 0 {
                            Some(task_snapshot.total_bytes)
                        } else {
                            None
                        },
                        cancel.clone(),
                        Arc::clone(&stop_mode),
                        observer,
                    )
                    .await
                    .map(|_| ())
                }
                "fetch" => {
                    let url = task_snapshot.source_url.unwrap_or_default();
                    let effective_proxy = profile.proxy_url.as_deref().or(global_proxy.as_deref());
                    fetch_remote_url_to_bucket(
                        driver,
                        &url,
                        &task_snapshot.bucket,
                        &task_snapshot.key,
                        effective_proxy,
                        cancel.clone(),
                        observer,
                    )
                    .await
                    .map(|_| ())
                }
                _ => Ok(()),
            };

            {
                let mut handles = engine.handles.lock().expect("handles lock");
                handles.remove(&task_id);
            }

            match result {
                Ok(()) => {
                    let mut guard = engine.tasks.lock().expect("tasks lock");
                    if let Some(t) = guard.iter_mut().find(|t| t.id == task_id) {
                        t.status = "completed".to_string();
                        t.speed_bps = 0;
                        if t.total_bytes > 0 {
                            t.transferred_bytes = t.total_bytes;
                        }
                        t.checkpoint = None;
                        t.updated_at_ms = now_ms();
                    }
                    drop(guard);
                    engine.emit_and_persist(true);
                }
                Err(e) if e.is_cancelled() => {
                    let mode = *stop_mode.lock().await;
                    engine.finish_cancelled(&task_id, mode);
                }
                Err(e) => {
                    engine.finish_failed(&task_id, e.to_string());
                }
            }
        });
    }

    fn finish_cancelled(&self, task_id: &str, mode: StopMode) {
        {
            let mut handles = self.handles.lock().expect("handles lock");
            handles.remove(task_id);
        }
        {
            let mut guard = self.tasks.lock().expect("tasks lock");
            if let Some(t) = guard.iter_mut().find(|t| t.id == task_id) {
                t.status = match mode {
                    StopMode::Pause => "paused".to_string(),
                    StopMode::Cancel => {
                        t.checkpoint = None;
                        "cancelled".to_string()
                    }
                };
                t.speed_bps = 0;
                t.updated_at_ms = now_ms();
            }
        }
        self.emit_and_persist(true);
    }

    fn finish_failed(&self, task_id: &str, err: String) {
        {
            let mut handles = self.handles.lock().expect("handles lock");
            handles.remove(task_id);
        }
        {
            let mut guard = self.tasks.lock().expect("tasks lock");
            if let Some(t) = guard.iter_mut().find(|t| t.id == task_id) {
                t.status = "failed".to_string();
                t.speed_bps = 0;
                t.error = Some(err);
                t.updated_at_ms = now_ms();
            }
        }
        self.emit_and_persist(true);
    }
}

struct EngineTaskObserver {
    task_id: String,
    engine: Arc<TransferQueueEngine>,
}

impl TransferObserver for EngineTaskObserver {
    fn on_progress(&self, progress: TransferProgress) {
        {
            let mut guard = self.engine.tasks.lock().expect("tasks lock");
            if let Some(t) = guard.iter_mut().find(|t| t.id == self.task_id) {
                t.transferred_bytes = progress.transferred_bytes;
                if progress.total_bytes > 0 {
                    t.total_bytes = progress.total_bytes;
                }
                t.speed_bps = progress.speed_bps;
                t.updated_at_ms = now_ms();
            }
        }
        self.engine.emit_and_persist(false);
    }

    fn on_checkpoint(&self, checkpoint: &MultipartCheckpoint) {
        {
            let mut guard = self.engine.tasks.lock().expect("tasks lock");
            if let Some(t) = guard.iter_mut().find(|t| t.id == self.task_id) {
                t.checkpoint = Some(checkpoint.clone());
                t.updated_at_ms = now_ms();
            }
        }
        self.engine.emit_and_persist(true);
    }
}

fn serialize_snapshot(tasks: &[TransferTaskRecord]) -> String {
    let mut active_count = 0;
    let mut queued_count = 0;
    let mut completed_count = 0;
    let mut failed_count = 0;
    for t in tasks {
        match t.status.as_str() {
            "running" => active_count += 1,
            "queued" => queued_count += 1,
            "completed" => completed_count += 1,
            "failed" => failed_count += 1,
            _ => {}
        }
    }
    serde_json::to_string(&TransferQueueSnapshot {
        tasks: tasks.to_vec(),
        active_count,
        queued_count,
        completed_count,
        failed_count,
    })
    .unwrap_or_else(|_| "{\"tasks\":[]}".to_string())
}

fn normalize_prefix(raw: &str) -> String {
    let t = raw.trim().trim_start_matches('/');
    if t.is_empty() {
        String::new()
    } else if t.ends_with('/') {
        t.to_string()
    } else {
        format!("{t}/")
    }
}

fn expand_local_paths(paths: &[String], base_prefix: &str) -> Vec<(PathBuf, String, u64)> {
    let mut out = Vec::new();
    for raw in paths {
        let cleaned = raw.strip_prefix("file://").unwrap_or(raw);
        let decoded = percent_decode_path(cleaned);
        let p = PathBuf::from(&decoded);
        if p.is_file() {
            let size = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            let name = p
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "file".to_string());
            out.push((p, format!("{base_prefix}{name}"), size));
        } else if p.is_dir() {
            let root_name = p
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "folder".to_string());
            walk_dir_recursive(&p, &p, &format!("{base_prefix}{root_name}/"), &mut out);
        }
    }
    out
}

fn walk_dir_recursive(
    base: &PathBuf,
    current: &PathBuf,
    prefix: &str,
    out: &mut Vec<(PathBuf, String, u64)>,
) {
    let Ok(rd) = std::fs::read_dir(current) else {
        return;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".DS_Store" || name == "Thumbs.db" || name == ".git" {
            continue;
        }
        if p.is_dir() {
            walk_dir_recursive(base, &p, prefix, out);
        } else if p.is_file() {
            let rel = p
                .strip_prefix(base)
                .map(|r| r.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/"))
                .unwrap_or(name);
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            out.push((p, format!("{prefix}{rel}"), size));
        }
    }
}

fn percent_decode_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2]))
        {
            out.push((hi << 4) | lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use oss_sdk::model::ProviderKind;

    fn dummy_profile() -> AccountProfile {
        AccountProfile {
            uuid: "acc-test-1".to_string(),
            provider: ProviderKind::CustomS3,
            name: "Local Test".to_string(),
            access_key: "ak".to_string(),
            secret_key: "sk".to_string(),
            endpoint: Some("http://127.0.0.1:9".to_string()),
            region: Some("us-east-1".to_string()),
            force_path_style: true,
            default_bucket: Some("demo".to_string()),
            ..Default::default()
        }
    }

    #[test]
    fn queue_lifecycle_pause_cancel_and_clear_without_nsh_host() {
        let engine = TransferQueueEngine::new_in_memory();
        let profile = dummy_profile();

        let snap = crate::runtime::tokio_handle().block_on(async {
            // Acquire all permits briefly so queued item transitions deterministically before worker starts
            let permits = Arc::clone(&engine.concurrency)
                .acquire_many_owned(3)
                .await
                .expect("permits");

            let id = engine
                .enqueue_url_fetch(
                    profile.clone(),
                    None,
                    "demo".to_string(),
                    "test/file.bin".to_string(),
                    "http://127.0.0.1:9/file.bin".to_string(),
                )
                .await;

            engine.pause_task(&id).await;
            drop(permits);
            tokio::task::yield_now().await;

            // Even while paused/cancelled, snapshot stays valid JSON and never panics without NSH host
            engine.cancel_task(&id).await;
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            engine.clear_finished().await;
            engine.current_snapshot_json()
        });

        let parsed: serde_json::Value = serde_json::from_str(&snap).expect("valid snapshot json");
        assert!(parsed.get("tasks").and_then(|v| v.as_array()).is_some());
    }
}
