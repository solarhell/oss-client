//! Tokio runtime bridge for `oss-native`.
//!
//! Ensures background task spawning and blocking FS work never panic even when called outside
//! an ambient Tokio context, while preferring and reusing NSH's shared Tokio runtime whenever
//! an async entrypoint has already captured its handle.

use std::future::Future;
use std::sync::OnceLock;

use tokio::runtime::{Builder, Handle, Runtime};
use tokio::task::JoinHandle;

static CAPTURED_RUNTIME: OnceLock<Handle> = OnceLock::new();
static FALLBACK_RUNTIME: OnceLock<Runtime> = OnceLock::new();

/// Captures NSH's active Tokio runtime handle when called from within an async task/poller.
pub fn capture_current_runtime() {
    if let Ok(handle) = Handle::try_current() {
        let _ = CAPTURED_RUNTIME.set(handle);
    }
}

/// Returns the ambient Tokio runtime handle, a previously captured NSH runtime handle,
/// or a lazily initialized fallback multi-thread Tokio runtime.
pub fn tokio_handle() -> Handle {
    if let Ok(handle) = Handle::try_current() {
        return handle;
    }
    if let Some(handle) = CAPTURED_RUNTIME.get() {
        return handle.clone();
    }
    FALLBACK_RUNTIME
        .get_or_init(|| {
            Builder::new_multi_thread()
                .worker_threads(2)
                .thread_name("oss-native-bg")
                .enable_all()
                .build()
                .expect("oss-native fallback tokio runtime starts")
        })
        .handle()
        .clone()
}

/// Spawns an async background task onto NSH's Tokio runtime (or fallback runtime if uncaptured).
pub fn spawn_bg<F>(fut: F) -> JoinHandle<F::Output>
where
    F: Future + Send + 'static,
    F::Output: Send + 'static,
{
    tokio_handle().spawn(fut)
}

/// Spawns blocking filesystem/CPU work onto Tokio's blocking thread pool safely.
pub fn spawn_blocking_bg<F, R>(f: F) -> JoinHandle<R>
where
    F: FnOnce() -> R + Send + 'static,
    R: Send + 'static,
{
    tokio_handle().spawn_blocking(f)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn spawn_bg_works_without_ambient_tokio_runtime() {
        assert!(Handle::try_current().is_err());
        let done = Arc::new(AtomicBool::new(false));
        let done_clone = Arc::clone(&done);

        let handle = spawn_bg(async move {
            tokio::task::yield_now().await;
            done_clone.store(true, Ordering::SeqCst);
            42_u32
        });

        let val = tokio_handle().block_on(handle).expect("task completed");
        assert_eq!(val, 42);
        assert!(done.load(Ordering::SeqCst));
    }

    #[test]
    fn spawn_bg_reuses_active_tokio_runtime() {
        let rt = Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("test runtime");

        let val = rt.block_on(async move {
            let expected_id = Handle::current().id();
            assert_eq!(tokio_handle().id(), expected_id);
            spawn_bg(async move { Handle::current().id() })
                .await
                .expect("joined")
        });

        assert_eq!(rt.handle().id(), val);
    }
}
