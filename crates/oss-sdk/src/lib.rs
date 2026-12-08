//! Pure-Rust multi-cloud object storage SDK for S3-compatible and Aliyun OSS backends.

pub mod aliyun;
pub mod crc64;
pub mod driver;
pub mod error;
pub mod http_client;
pub mod model;
pub mod r2_api;
pub mod s3;
pub mod signer;
pub mod sts;
pub mod sync;
pub mod transfer;
pub mod xml;

pub use driver::{StorageDriver, create_driver, list_all_objects};
pub use error::{SdkError, SdkResult};
pub use model::*;

/// SDK crate version string.
pub fn sdk_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
