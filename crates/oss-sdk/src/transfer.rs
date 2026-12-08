use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};

use bytes::Bytes;
use futures_util::{Stream, StreamExt};
use reqwest::Body;
use serde::{Deserialize, Serialize};
use tokio::fs::{File, OpenOptions};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, SeekFrom};
use tokio::sync::{Mutex, Semaphore};
use tokio_util::io::ReaderStream;
use tokio_util::sync::CancellationToken;

use crate::crc64::Crc64;
use crate::driver::StorageDriver;
use crate::error::{SdkError, SdkResult};
use crate::http_client::build_http_client;

/// Threshold (5 MiB) above which uploads automatically use concurrent multipart transfer.
pub const DEFAULT_MULTIPART_THRESHOLD: u64 = 5 * 1024 * 1024;
/// Default chunk size (5 MiB) per multipart part.
pub const DEFAULT_PART_SIZE: u64 = 5 * 1024 * 1024;

/// Persisted multipart state enabling true pause and resume across app restarts.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct MultipartCheckpoint {
    /// Cloud-issued multipart upload ID.
    pub upload_id: String,
    /// Fixed byte size per part.
    pub part_size: u64,
    /// Map from 1-based part number to server-returned ETag.
    pub completed_parts: BTreeMap<u32, String>,
    /// Source file byte length at initiation time.
    pub file_size: u64,
    /// Source file mtime in milliseconds to invalidate stale checkpoints.
    #[serde(default)]
    pub file_mtime_ms: Option<i64>,
}

/// Real-time progress snapshot emitted by transfer operations.
#[derive(Debug, Clone, Copy, Default)]
pub struct TransferProgress {
    /// Bytes transferred so far.
    pub transferred_bytes: u64,
    /// Total expected bytes (0 if unknown for chunked remote URL fetch).
    pub total_bytes: u64,
    /// Smoothed transfer speed in bytes/sec.
    pub speed_bps: u64,
}

/// Options controlling file uploads.
#[derive(Debug, Clone)]
pub struct UploadOptions {
    /// Target bucket name.
    pub bucket: String,
    /// Destination object key.
    pub key: String,
    /// Local source file path.
    pub local_path: PathBuf,
    /// Overwrite if an object with `key` already exists.
    pub overwrite: bool,
    /// Multipart threshold in bytes (defaults to 5 MiB).
    pub multipart_threshold: u64,
    /// Maximum concurrent parts for multipart uploads.
    pub part_concurrency: usize,
    /// Optional resume checkpoint loaded from previous paused session.
    pub checkpoint: Option<MultipartCheckpoint>,
}

impl Default for UploadOptions {
    fn default() -> Self {
        Self {
            bucket: String::new(),
            key: String::new(),
            local_path: PathBuf::new(),
            overwrite: true,
            multipart_threshold: DEFAULT_MULTIPART_THRESHOLD,
            part_concurrency: 4,
            checkpoint: None,
        }
    }
}

/// Outcome returned when an upload finishes.
#[derive(Debug, Clone, Default)]
pub struct UploadOutcome {
    /// Returned server ETag.
    pub etag: Option<String>,
    /// Returned Aliyun CRC64 header, if available.
    pub crc64: Option<String>,
    /// Local computed CRC64 (when single-part streamed cleanly).
    pub local_crc64: Option<u64>,
    /// Total uploaded bytes.
    pub total_bytes: u64,
}

/// Reason a transfer terminated prematurely (differentiating Pause from permanent Cancel).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopMode {
    /// Suspend task and keep remote multipart parts / local `.part` file for resume.
    Pause,
    /// Permanently cancel and clean up partial state.
    Cancel,
}

/// Callback interface for receiving progress updates and persisting multipart checkpoints.
pub trait TransferObserver: Send + Sync {
    /// Called throttled during byte transfer.
    fn on_progress(&self, progress: TransferProgress);

    /// Called whenever a multipart `UploadId` is initiated or a part completes.
    fn on_checkpoint(&self, checkpoint: &MultipartCheckpoint);
}

/// No-op observer convenience implementation.
pub struct NoopObserver;
impl TransferObserver for NoopObserver {
    fn on_progress(&self, _progress: TransferProgress) {}
    fn on_checkpoint(&self, _checkpoint: &MultipartCheckpoint) {}
}

struct SpeedMeter {
    started: Instant,
    last_emit: Instant,
    base_bytes: u64,
}

impl SpeedMeter {
    fn new(initial_bytes: u64) -> Self {
        let now = Instant::now();
        Self {
            started: now,
            last_emit: now,
            base_bytes: initial_bytes,
        }
    }

    fn maybe_emit(
        &mut self,
        transferred: u64,
        total: u64,
        observer: &dyn TransferObserver,
        force: bool,
    ) {
        let now = Instant::now();
        if !force && now.duration_since(self.last_emit) < Duration::from_millis(120) {
            return;
        }
        self.last_emit = now;
        let elapsed = now.duration_since(self.started).as_secs_f64().max(0.05);
        let delta = transferred.saturating_sub(self.base_bytes) as f64;
        observer.on_progress(TransferProgress {
            transferred_bytes: transferred,
            total_bytes: total,
            speed_bps: (delta / elapsed) as u64,
        });
    }
}

/// Uploads a local file using streaming single-part (`< 5 MiB`) or resumable concurrent multipart
/// (`>= 5 MiB`) with optional CRC64 verification and overwrite check.
pub async fn upload_file(
    driver: Arc<dyn StorageDriver>,
    opts: UploadOptions,
    cancel: CancellationToken,
    stop_mode: Arc<Mutex<StopMode>>,
    observer: Arc<dyn TransferObserver>,
) -> SdkResult<UploadOutcome> {
    if cancel.is_cancelled() {
        return Err(SdkError::Cancelled);
    }

    let meta = tokio::fs::metadata(&opts.local_path).await?;
    let file_size = meta.len();
    let file_mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64);

    if !opts.overwrite {
        match driver.head_object(&opts.bucket, &opts.key).await {
            Ok(_) => {
                return Err(SdkError::Conflict(format!(
                    "Object `{}` already exists (overwrite disabled)",
                    opts.key
                )));
            }
            Err(SdkError::NotFound(_)) => {}
            Err(e) => return Err(e),
        }
    }

    let content_type = mime_guess::from_path(&opts.local_path)
        .first()
        .map(|m| m.to_string())
        .unwrap_or_else(|| "application/octet-stream".to_string());

    if file_size < opts.multipart_threshold {
        return upload_single_part(driver, &opts, file_size, &content_type, cancel, observer).await;
    }

    upload_multipart(
        driver,
        &opts,
        file_size,
        file_mtime_ms,
        &content_type,
        cancel,
        stop_mode,
        observer,
    )
    .await
}

async fn upload_single_part(
    driver: Arc<dyn StorageDriver>,
    opts: &UploadOptions,
    file_size: u64,
    content_type: &str,
    cancel: CancellationToken,
    observer: Arc<dyn TransferObserver>,
) -> SdkResult<UploadOutcome> {
    let file = File::open(&opts.local_path).await?;
    let counter = Arc::new(AtomicU64::new(0));
    let crc = Arc::new(std::sync::Mutex::new(Crc64::new()));
    let meter = Arc::new(std::sync::Mutex::new(SpeedMeter::new(0)));

    let base_stream = ReaderStream::with_capacity(file, 64 * 1024);
    let tracked = CancelProgressStream {
        inner: base_stream,
        cancel: cancel.clone(),
        counter: Arc::clone(&counter),
        total: file_size,
        observer: Arc::clone(&observer),
        meter: Arc::clone(&meter),
        crc: Some(Arc::clone(&crc)),
    };

    let body = Body::wrap_stream(tracked);
    let put = tokio::select! {
        res = driver.put_object_body(&opts.bucket, &opts.key, body, Some(file_size), Some(content_type)) => res?,
        _ = cancel.cancelled() => return Err(SdkError::Cancelled),
    };

    let local_crc64 = crc.lock().expect("crc lock").finish();
    if let Some(ref remote_crc) = put.crc64
        && remote_crc != &local_crc64.to_string()
    {
        return Err(SdkError::Http {
            status: 500,
            code: Some("CRC64Mismatch".to_string()),
            message: format!(
                "CRC64 mismatch on `{}` (local={local_crc64}, remote={remote_crc})",
                opts.key
            ),
            request_id: None,
        });
    }

    observer.on_progress(TransferProgress {
        transferred_bytes: file_size,
        total_bytes: file_size,
        speed_bps: 0,
    });

    Ok(UploadOutcome {
        etag: put.etag,
        crc64: put.crc64,
        local_crc64: Some(local_crc64),
        total_bytes: file_size,
    })
}

#[allow(clippy::too_many_arguments)]
async fn upload_multipart(
    driver: Arc<dyn StorageDriver>,
    opts: &UploadOptions,
    file_size: u64,
    file_mtime_ms: Option<i64>,
    content_type: &str,
    cancel: CancellationToken,
    stop_mode: Arc<Mutex<StopMode>>,
    observer: Arc<dyn TransferObserver>,
) -> SdkResult<UploadOutcome> {
    let part_size = calculate_part_size(file_size);
    let mut checkpoint = match opts.checkpoint.clone() {
        Some(cp)
            if cp.file_size == file_size
                && cp.part_size == part_size
                && cp.file_mtime_ms == file_mtime_ms =>
        {
            cp
        }
        _ => {
            let upload_id = driver
                .initiate_multipart(&opts.bucket, &opts.key, Some(content_type))
                .await?;
            let cp = MultipartCheckpoint {
                upload_id,
                part_size,
                completed_parts: BTreeMap::new(),
                file_size,
                file_mtime_ms,
            };
            observer.on_checkpoint(&cp);
            cp
        }
    };

    let total_parts = file_size.div_ceil(part_size) as u32;
    let already_done_bytes: u64 = checkpoint
        .completed_parts
        .keys()
        .map(|&p| part_len(p, total_parts, part_size, file_size))
        .sum();

    let transferred = Arc::new(AtomicU64::new(already_done_bytes));
    let meter = Arc::new(std::sync::Mutex::new(SpeedMeter::new(already_done_bytes)));
    {
        let mut m = meter.lock().expect("meter lock");
        m.maybe_emit(already_done_bytes, file_size, observer.as_ref(), true);
    }

    let checkpoint_arc = Arc::new(Mutex::new(checkpoint.clone()));
    let semaphore = Arc::new(Semaphore::new(opts.part_concurrency.clamp(1, 8)));
    let mut handles = Vec::new();

    for part_num in 1..=total_parts {
        if checkpoint.completed_parts.contains_key(&part_num) {
            continue;
        }
        let permit = tokio::select! {
            p = Arc::clone(&semaphore).acquire_owned() => {
                p.map_err(|_| SdkError::Cancelled)?
            }
            _ = cancel.cancelled() => return Err(SdkError::Cancelled),
        };

        let driver = Arc::clone(&driver);
        let bucket = opts.bucket.clone();
        let key = opts.key.clone();
        let upload_id = checkpoint.upload_id.clone();
        let local_path = opts.local_path.clone();
        let cancel = cancel.clone();
        let transferred = Arc::clone(&transferred);
        let meter = Arc::clone(&meter);
        let observer = Arc::clone(&observer);
        let checkpoint_arc = Arc::clone(&checkpoint_arc);

        let offset = (part_num as u64 - 1) * part_size;
        let len = part_len(part_num, total_parts, part_size, file_size);

        handles.push(tokio::spawn(async move {
            let _permit = permit;
            let res = upload_single_chunk(
                driver,
                &bucket,
                &key,
                &upload_id,
                part_num,
                &local_path,
                offset,
                len,
                file_size,
                cancel,
                transferred,
                meter,
                Arc::clone(&observer),
            )
            .await;

            if let Ok(ref etag) = res {
                let mut guard = checkpoint_arc.lock().await;
                guard.completed_parts.insert(part_num, etag.clone());
                observer.on_checkpoint(&guard);
            }
            res
        }));
    }

    let mut first_err: Option<SdkError> = None;
    for handle in handles {
        match handle.await {
            Ok(Ok(_etag)) => {}
            Ok(Err(e)) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
            }
            Err(join_err) => {
                if first_err.is_none() {
                    first_err = Some(SdkError::InvalidConfig(format!(
                        "Part task join failure: {join_err}"
                    )));
                }
            }
        }
    }

    checkpoint = checkpoint_arc.lock().await.clone();

    if let Some(err) = first_err {
        if err.is_cancelled() && *stop_mode.lock().await == StopMode::Cancel {
            let _ = driver
                .abort_multipart(&opts.bucket, &opts.key, &checkpoint.upload_id)
                .await;
        }
        return Err(err);
    }

    let ordered_parts: Vec<(u32, String)> = checkpoint.completed_parts.into_iter().collect();
    let complete = driver
        .complete_multipart(
            &opts.bucket,
            &opts.key,
            &checkpoint.upload_id,
            &ordered_parts,
        )
        .await?;

    observer.on_progress(TransferProgress {
        transferred_bytes: file_size,
        total_bytes: file_size,
        speed_bps: 0,
    });

    Ok(UploadOutcome {
        etag: complete.etag,
        crc64: complete.crc64,
        local_crc64: None,
        total_bytes: file_size,
    })
}

#[allow(clippy::too_many_arguments)]
async fn upload_single_chunk(
    driver: Arc<dyn StorageDriver>,
    bucket: &str,
    key: &str,
    upload_id: &str,
    part_number: u32,
    path: &Path,
    offset: u64,
    len: u64,
    total_file_size: u64,
    cancel: CancellationToken,
    transferred: Arc<AtomicU64>,
    meter: Arc<std::sync::Mutex<SpeedMeter>>,
    observer: Arc<dyn TransferObserver>,
) -> SdkResult<String> {
    if cancel.is_cancelled() {
        return Err(SdkError::Cancelled);
    }
    let mut file = File::open(path).await?;
    file.seek(SeekFrom::Start(offset)).await?;
    let bounded = file.take(len);
    let stream = ReaderStream::with_capacity(bounded, 64 * 1024);

    let tracked = CancelProgressStream {
        inner: stream,
        cancel: cancel.clone(),
        counter: transferred,
        total: total_file_size,
        observer,
        meter,
        crc: None,
    };

    tokio::select! {
        res = driver.upload_part(bucket, key, upload_id, part_number, Body::wrap_stream(tracked), len) => res,
        _ = cancel.cancelled() => Err(SdkError::Cancelled),
    }
}

/// Downloads a remote object via streaming chunk writes to `<dest>.part` (with range resume)
/// then atomically renames to `dest`.
#[allow(clippy::too_many_arguments)]
pub async fn download_file(
    driver: Arc<dyn StorageDriver>,
    bucket: &str,
    key: &str,
    dest_path: &Path,
    expected_total_size: Option<u64>,
    cancel: CancellationToken,
    stop_mode: Arc<Mutex<StopMode>>,
    observer: Arc<dyn TransferObserver>,
) -> SdkResult<u64> {
    if cancel.is_cancelled() {
        return Err(SdkError::Cancelled);
    }

    if let Some(parent) = dest_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    let part_path = temp_part_path(dest_path);
    let existing_len = tokio::fs::metadata(&part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let total_known = if let Some(sz) = expected_total_size {
        Some(sz)
    } else {
        driver
            .head_object(bucket, key)
            .await
            .ok()
            .map(|h| h.content_length)
    };

    // Guard against stale `.part` file longer than remote object.
    let resume_from = match (existing_len, total_known) {
        (pos, Some(tot)) if pos > 0 && pos < tot => Some(pos),
        _ => None,
    };

    let mut file = if resume_from.is_some() {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&part_path)
            .await?
    } else {
        File::create(&part_path).await?
    };

    let mut resp = driver.get_object_stream(bucket, key, resume_from).await?;
    let starting = resume_from.unwrap_or(0);
    let total_bytes = total_known
        .or_else(|| resp.content_length.map(|n| n + starting))
        .unwrap_or(0);

    let mut transferred = starting;
    let mut meter = SpeedMeter::new(starting);
    meter.maybe_emit(transferred, total_bytes, observer.as_ref(), true);

    loop {
        tokio::select! {
            chunk = resp.stream.next() => {
                match chunk {
                    Some(Ok(bytes)) => {
                        file.write_all(&bytes).await?;
                        transferred += bytes.len() as u64;
                        meter.maybe_emit(transferred, total_bytes, observer.as_ref(), false);
                    }
                    Some(Err(e)) => return Err(SdkError::Io(e)),
                    None => break,
                }
            }
            _ = cancel.cancelled() => {
                let _ = file.flush().await;
                if *stop_mode.lock().await == StopMode::Cancel {
                    let _ = tokio::fs::remove_file(&part_path).await;
                }
                return Err(SdkError::Cancelled);
            }
        }
    }

    file.flush().await?;
    drop(file);
    tokio::fs::rename(&part_path, dest_path).await?;

    observer.on_progress(TransferProgress {
        transferred_bytes: transferred,
        total_bytes: total_bytes.max(transferred),
        speed_bps: 0,
    });

    Ok(transferred)
}

/// Fetches a remote HTTP/HTTPS URL and streams it into object storage (multipart when >= 5 MiB).
pub async fn fetch_remote_url_to_bucket(
    driver: Arc<dyn StorageDriver>,
    source_url: &str,
    bucket: &str,
    key: &str,
    proxy_url: Option<&str>,
    cancel: CancellationToken,
    observer: Arc<dyn TransferObserver>,
) -> SdkResult<UploadOutcome> {
    if cancel.is_cancelled() {
        return Err(SdkError::Cancelled);
    }

    let client = build_http_client(proxy_url)?;
    let resp = tokio::select! {
        r = client.get(source_url).send() => r?,
        _ = cancel.cancelled() => return Err(SdkError::Cancelled),
    };
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(SdkError::from_http_response(status, &body, None));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string)
        .unwrap_or_else(|| {
            mime_guess::from_path(key)
                .first()
                .map(|m| m.to_string())
                .unwrap_or_else(|| "application/octet-stream".to_string())
        });

    let mut stream = resp.bytes_stream();
    let mut meter = SpeedMeter::new(0);
    let mut uploaded: u64 = 0;

    // Small known objects upload in a single streaming request directly without buffering chunks.
    if total_bytes > 0 && total_bytes < DEFAULT_MULTIPART_THRESHOLD {
        let counter = Arc::new(AtomicU64::new(0));
        let meter_arc = Arc::new(std::sync::Mutex::new(SpeedMeter::new(0)));
        let mapped = CancelProgressStream {
            inner: stream.map(|r| r.map_err(std::io::Error::other)),
            cancel: cancel.clone(),
            counter,
            total: total_bytes,
            observer: Arc::clone(&observer),
            meter: meter_arc,
            crc: None,
        };
        let put = driver
            .put_object_body(
                bucket,
                key,
                Body::wrap_stream(mapped),
                Some(total_bytes),
                Some(&content_type),
            )
            .await?;
        observer.on_progress(TransferProgress {
            transferred_bytes: total_bytes,
            total_bytes,
            speed_bps: 0,
        });
        return Ok(UploadOutcome {
            etag: put.etag,
            crc64: put.crc64,
            local_crc64: None,
            total_bytes,
        });
    }

    // Large or unknown Content-Length stream: read up to 5 MiB chunks and upload seamlessly.
    let mut first_buf = Vec::with_capacity(DEFAULT_PART_SIZE as usize);
    let mut multipart_id: Option<String> = None;
    let mut completed_parts: Vec<(u32, String)> = Vec::new();
    let mut part_num: u32 = 1;

    loop {
        let next_chunk = tokio::select! {
            c = stream.next() => c,
            _ = cancel.cancelled() => {
                if let Some(uid) = multipart_id {
                    let _ = driver.abort_multipart(bucket, key, &uid).await;
                }
                return Err(SdkError::Cancelled);
            }
        };

        match next_chunk {
            Some(Ok(chunk)) => {
                first_buf.extend_from_slice(&chunk);
                uploaded += chunk.len() as u64;
                meter.maybe_emit(
                    uploaded,
                    total_bytes.max(uploaded),
                    observer.as_ref(),
                    false,
                );

                if first_buf.len() as u64 >= DEFAULT_PART_SIZE {
                    let upload_id = match multipart_id {
                        Some(ref id) => id.clone(),
                        None => {
                            let id = driver
                                .initiate_multipart(bucket, key, Some(&content_type))
                                .await?;
                            multipart_id = Some(id.clone());
                            id
                        }
                    };
                    let part_bytes = std::mem::take(&mut first_buf);
                    let len = part_bytes.len() as u64;
                    let etag = driver
                        .upload_part(
                            bucket,
                            key,
                            &upload_id,
                            part_num,
                            Body::from(part_bytes),
                            len,
                        )
                        .await?;
                    completed_parts.push((part_num, etag));
                    part_num += 1;
                }
            }
            Some(Err(e)) => {
                if let Some(uid) = multipart_id {
                    let _ = driver.abort_multipart(bucket, key, &uid).await;
                }
                return Err(SdkError::Transport(e));
            }
            None => break,
        }
    }

    let put = if let Some(upload_id) = multipart_id {
        if !first_buf.is_empty() {
            let len = first_buf.len() as u64;
            let etag = driver
                .upload_part(
                    bucket,
                    key,
                    &upload_id,
                    part_num,
                    Body::from(first_buf),
                    len,
                )
                .await?;
            completed_parts.push((part_num, etag));
        }
        driver
            .complete_multipart(bucket, key, &upload_id, &completed_parts)
            .await?
    } else {
        let len = first_buf.len() as u64;
        driver
            .put_object_body(
                bucket,
                key,
                Body::from(first_buf),
                Some(len),
                Some(&content_type),
            )
            .await?
    };

    observer.on_progress(TransferProgress {
        transferred_bytes: uploaded,
        total_bytes: uploaded,
        speed_bps: 0,
    });

    Ok(UploadOutcome {
        etag: put.etag,
        crc64: put.crc64,
        local_crc64: None,
        total_bytes: uploaded,
    })
}

fn calculate_part_size(file_size: u64) -> u64 {
    let min_for_10k = file_size.div_ceil(10_000);
    DEFAULT_PART_SIZE.max(min_for_10k)
}

fn part_len(part_num: u32, total_parts: u32, part_size: u64, total_size: u64) -> u64 {
    if part_num < total_parts {
        part_size
    } else {
        let rem = total_size % part_size;
        if rem == 0 { part_size } else { rem }
    }
}

fn temp_part_path(dest: &Path) -> PathBuf {
    let mut p = dest.as_os_str().to_os_string();
    p.push(".part");
    PathBuf::from(p)
}

struct CancelProgressStream<S> {
    inner: S,
    cancel: CancellationToken,
    counter: Arc<AtomicU64>,
    total: u64,
    observer: Arc<dyn TransferObserver>,
    meter: Arc<std::sync::Mutex<SpeedMeter>>,
    crc: Option<Arc<std::sync::Mutex<Crc64>>>,
}

impl<S> Stream for CancelProgressStream<S>
where
    S: Stream<Item = Result<Bytes, std::io::Error>> + Unpin,
{
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.cancel.is_cancelled() {
            return Poll::Ready(Some(Err(std::io::Error::new(
                std::io::ErrorKind::Interrupted,
                "cancelled",
            ))));
        }

        match Pin::new(&mut self.inner).poll_next(cx) {
            Poll::Ready(Some(Ok(chunk))) => {
                if let Some(ref crc) = self.crc
                    && let Ok(mut guard) = crc.lock()
                {
                    guard.update(&chunk);
                }
                let prev = self
                    .counter
                    .fetch_add(chunk.len() as u64, Ordering::Relaxed);
                let now_total = prev + chunk.len() as u64;
                if let Ok(mut m) = self.meter.lock() {
                    m.maybe_emit(now_total, self.total, self.observer.as_ref(), false);
                }
                Poll::Ready(Some(Ok(chunk)))
            }
            other => other,
        }
    }
}
