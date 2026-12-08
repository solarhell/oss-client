//! Request signing and presigned URL generation for S3 SigV4 and Aliyun OSS V4.

pub mod oss_v4;
pub mod s3_v4;

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};

/// RFC 3986 unreserved characters set used for AWS SigV4 / Aliyun OSS V4 encoding:
/// leaves `A-Z a-z 0-9 - . _ ~` unencoded, percent-encoding everything else cleanly.
pub const AWS_URI_ENCODE_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

/// Encodes a single query component or URI segment using strict SigV4/OSS4 RFC3986 rules.
pub fn encode_component(raw: &str) -> String {
    utf8_percent_encode(raw, AWS_URI_ENCODE_SET).to_string()
}

/// Encodes a URL path while preserving forward slash `/` path separators.
pub fn encode_uri_path(raw: &str) -> String {
    raw.split('/')
        .map(encode_component)
        .collect::<Vec<_>>()
        .join("/")
}

/// Formats a canonical query string sorted lexicographically by encoded key then encoded value.
pub fn canonical_query_string(params: &[(String, String)]) -> String {
    let mut encoded: Vec<(String, String)> = params
        .iter()
        .map(|(k, v)| (encode_component(k), encode_component(v)))
        .collect();
    encoded.sort();
    encoded
        .into_iter()
        .map(|(k, v)| {
            if v.is_empty() {
                format!("{k}=")
            } else {
                format!("{k}={v}")
            }
        })
        .collect::<Vec<_>>()
        .join("&")
}
