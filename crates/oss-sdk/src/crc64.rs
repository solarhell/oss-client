use base64::Engine;
use md5::{Digest as Md5Digest, Md5};
use sha2::Sha256;

/// Reflected ECMA-182 polynomial (`0xC96C_5795_D787_0F42`), matching Aliyun OSS
/// `x-oss-hash-crc64ecma` (`CRC-64/XZ` / ECMA-182).
const CRC64_ECMA_POLY: u64 = 0xC96C_5795_D787_0F42;

const CRC64_TABLE: [u64; 256] = build_crc64_table();

const fn build_crc64_table() -> [u64; 256] {
    let mut table = [0u64; 256];
    let mut i = 0usize;
    while i < 256 {
        let mut crc = i as u64;
        let mut j = 0usize;
        while j < 8 {
            if crc & 1 == 1 {
                crc = (crc >> 1) ^ CRC64_ECMA_POLY;
            } else {
                crc >>= 1;
            }
            j += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
}

/// Streaming ECMA-182 CRC64 hasher used by Aliyun OSS (`x-oss-hash-crc64ecma`).
#[derive(Debug, Clone)]
pub struct Crc64 {
    state: u64,
}

impl Default for Crc64 {
    fn default() -> Self {
        Self::new()
    }
}

impl Crc64 {
    /// Creates a new CRC64 hasher initialized to zero.
    pub fn new() -> Self {
        Self { state: 0 }
    }

    /// Feeds bytes into the CRC64 accumulator.
    pub fn update(&mut self, bytes: &[u8]) {
        let mut crc = !self.state;
        for &b in bytes {
            let idx = ((crc ^ (b as u64)) & 0xFF) as usize;
            crc = CRC64_TABLE[idx] ^ (crc >> 8);
        }
        self.state = !crc;
    }

    /// Returns the finalized 64-bit ECMA-182 checksum.
    pub fn finish(&self) -> u64 {
        self.state
    }

    /// Computes ECMA-182 CRC64 in one pass.
    pub fn checksum(bytes: &[u8]) -> u64 {
        let mut h = Self::new();
        h.update(bytes);
        h.finish()
    }
}

/// Computes lowercase hexadecimal SHA-256 of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Computes standard Base64-encoded MD5 digest (used for `Content-MD5` headers).
pub fn md5_base64(bytes: &[u8]) -> String {
    let mut hasher = Md5::new();
    hasher.update(bytes);
    base64::engine::general_purpose::STANDARD.encode(hasher.finalize())
}

/// Computes lowercase hexadecimal MD5 digest (for ETag sanity comparisons on single-part uploads).
pub fn md5_hex(bytes: &[u8]) -> String {
    let mut hasher = Md5::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc64_ecma_matches_standard_test_vector() {
        // Check("123456789") for CRC-64/XZ (ECMA-182 reflected with init/xorout !0) = 0x995DC9BBDF1939FA.
        let sum = Crc64::checksum(b"123456789");
        assert_eq!(sum, 0x995D_C9BB_DF19_39FA);
        assert_eq!(sum.to_string(), "11051210869376104954");
    }

    #[test]
    fn crc64_streaming_matches_oneshot() {
        let mut h = Crc64::new();
        h.update(b"1234");
        h.update(b"56789");
        assert_eq!(h.finish(), Crc64::checksum(b"123456789"));
    }

    #[test]
    fn empty_sha256_matches_known_vector() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }
}
