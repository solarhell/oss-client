use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use reqwest::Method;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use sha2::Sha256;
use url::Url;

use crate::crc64::sha256_hex;
use crate::error::{SdkError, SdkResult};
use crate::signer::{canonical_query_string, encode_component, encode_uri_path};

type HmacSha256 = Hmac<Sha256>;

/// Host and canonical path resolved for a specific S3 request.
#[derive(Debug, Clone)]
pub struct ResolvedS3Target {
    /// Complete HTTP URL including encoded path and query string.
    pub url: Url,
    /// Host header value (`host[:port]`).
    pub host_header: String,
    /// Canonical URI path signed in SigV4 (`/...`).
    pub canonical_uri: String,
}

/// Resolves target URL, HTTP `Host`, and canonical URI path for S3 requests.
pub fn resolve_s3_target(
    base_endpoint: &Url,
    bucket: Option<&str>,
    object_key: Option<&str>,
    force_path_style: bool,
    query: &[(String, String)],
) -> SdkResult<ResolvedS3Target> {
    let mut url = base_endpoint.clone();
    let base_host = base_endpoint
        .host_str()
        .ok_or_else(|| SdkError::InvalidConfig("Endpoint URL missing hostname".to_string()))?;

    let use_path_style = force_path_style || bucket.is_none();
    let base_prefix = base_endpoint.path().trim_end_matches('/');

    let canonical_uri = match (bucket, object_key) {
        (None, _) => {
            if base_prefix.is_empty() {
                "/".to_string()
            } else {
                format!("{base_prefix}/")
            }
        }
        (Some(b), None) => {
            if use_path_style {
                let encoded_b = encode_component(b);
                if base_prefix.is_empty() {
                    format!("/{encoded_b}/")
                } else {
                    format!("{base_prefix}/{encoded_b}/")
                }
            } else {
                let new_host = format!("{b}.{base_host}");
                url.set_host(Some(&new_host))?;
                if base_prefix.is_empty() {
                    "/".to_string()
                } else {
                    format!("{base_prefix}/")
                }
            }
        }
        (Some(b), Some(key)) => {
            let trimmed_key = key.trim_start_matches('/');
            let encoded_key = encode_uri_path(trimmed_key);
            if use_path_style {
                let encoded_b = encode_component(b);
                if base_prefix.is_empty() {
                    format!("/{encoded_b}/{encoded_key}")
                } else {
                    format!("{base_prefix}/{encoded_b}/{encoded_key}")
                }
            } else {
                let new_host = format!("{b}.{base_host}");
                url.set_host(Some(&new_host))?;
                if base_prefix.is_empty() {
                    format!("/{encoded_key}")
                } else {
                    format!("{base_prefix}/{encoded_key}")
                }
            }
        }
    };

    url.set_path(&canonical_uri);
    if query.is_empty() {
        url.set_query(None);
    } else {
        let qs = encode_url_query(query);
        url.set_query(Some(&qs));
    }

    let host_header = match url.port() {
        Some(port) => format!("{}:{port}", url.host_str().unwrap_or_default()),
        None => url.host_str().unwrap_or_default().to_string(),
    };

    Ok(ResolvedS3Target {
        url,
        host_header,
        canonical_uri,
    })
}

fn encode_url_query(params: &[(String, String)]) -> String {
    params
        .iter()
        .map(|(k, v)| {
            if v.is_empty() {
                encode_component(k)
            } else {
                format!("{}={}", encode_component(k), encode_component(v))
            }
        })
        .collect::<Vec<_>>()
        .join("&")
}

/// Computes AWS Signature Version 4 signing key (`kSigning`).
pub fn derive_s3_signing_key(secret_key: &str, date_stamp: &str, region: &str) -> Vec<u8> {
    let k_date = hmac_sha256(
        format!("AWS4{secret_key}").as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    hmac_sha256(&k_service, b"aws4_request")
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC key accepts any size");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// Parameters for header-based AWS SigV4 signing.
pub struct S3SignParams<'a> {
    pub method: &'a Method,
    pub target: &'a ResolvedS3Target,
    pub query: &'a [(String, String)],
    pub extra_headers: &'a [(&'a str, &'a str)],
    pub payload_sha256: &'a str,
    pub access_key: &'a str,
    pub secret_key: &'a str,
    pub session_token: Option<&'a str>,
    pub region: &'a str,
    pub now: DateTime<Utc>,
}

/// Signs an HTTP request using AWS SigV4 (`Authorization`, `x-amz-date`, `x-amz-content-sha256`).
pub fn sign_s3_headers(params: S3SignParams<'_>) -> SdkResult<HeaderMap> {
    let amz_date = params.now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = params.now.format("%Y%m%d").to_string();

    let mut canonical_headers: BTreeMap<String, String> = BTreeMap::new();
    canonical_headers.insert("host".to_string(), params.target.host_header.clone());
    canonical_headers.insert(
        "x-amz-content-sha256".to_string(),
        params.payload_sha256.to_string(),
    );
    canonical_headers.insert("x-amz-date".to_string(), amz_date.clone());
    if let Some(token) = params.session_token.filter(|s| !s.is_empty()) {
        canonical_headers.insert("x-amz-security-token".to_string(), token.trim().to_string());
    }
    for (k, v) in params.extra_headers {
        canonical_headers.insert(k.to_ascii_lowercase(), collapse_whitespace(v));
    }

    let signed_headers = canonical_headers
        .keys()
        .cloned()
        .collect::<Vec<_>>()
        .join(";");
    let mut header_lines = String::new();
    for (k, v) in &canonical_headers {
        header_lines.push_str(k);
        header_lines.push(':');
        header_lines.push_str(v);
        header_lines.push('\n');
    }

    let canonical_qs = canonical_query_string(params.query);
    let canonical_request = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        params.method.as_str(),
        params.target.canonical_uri,
        canonical_qs,
        header_lines,
        signed_headers,
        params.payload_sha256
    );

    let scope = format!("{date_stamp}/{}/s3/aws4_request", params.region);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let signing_key = derive_s3_signing_key(params.secret_key, &date_stamp, params.region);
    let signature = hex::encode(hmac_sha256(&signing_key, string_to_sign.as_bytes()));
    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        params.access_key, scope, signed_headers, signature
    );

    let mut headers = HeaderMap::new();
    for (k, v) in &canonical_headers {
        if k == "host" {
            continue;
        }
        let name = HeaderName::from_bytes(k.as_bytes())
            .map_err(|e| SdkError::InvalidConfig(format!("Invalid header `{k}`: {e}")))?;
        let val = HeaderValue::from_str(v)
            .map_err(|e| SdkError::InvalidConfig(format!("Invalid header value `{k}`: {e}")))?;
        headers.insert(name, val);
    }
    headers.insert(
        reqwest::header::AUTHORIZATION,
        HeaderValue::from_str(&authorization)
            .map_err(|e| SdkError::InvalidConfig(format!("Invalid auth header: {e}")))?,
    );

    Ok(headers)
}

/// Generates an AWS SigV4 query-string presigned URL (`UNSIGNED-PAYLOAD`).
#[allow(clippy::too_many_arguments)]
pub fn presign_s3_url(
    base_endpoint: &Url,
    bucket: &str,
    key: &str,
    force_path_style: bool,
    method: &str,
    access_key: &str,
    secret_key: &str,
    session_token: Option<&str>,
    region: &str,
    expires_secs: u64,
    custom_domain: Option<&str>,
    extra_query: &[(String, String)],
    now: DateTime<Utc>,
) -> SdkResult<String> {
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let scope = format!("{date_stamp}/{region}/s3/aws4_request");

    let target = if let Some(domain) = custom_domain.map(str::trim).filter(|s| !s.is_empty()) {
        let with_scheme = if domain.contains("://") {
            domain.to_string()
        } else {
            format!("https://{domain}")
        };
        let mut custom_url = Url::parse(&with_scheme)?;
        let encoded_key = encode_uri_path(key.trim_start_matches('/'));
        let canonical_uri = format!("/{encoded_key}");
        custom_url.set_path(&canonical_uri);
        let host_header = match custom_url.port() {
            Some(p) => format!("{}:{p}", custom_url.host_str().unwrap_or_default()),
            None => custom_url.host_str().unwrap_or_default().to_string(),
        };
        ResolvedS3Target {
            url: custom_url,
            host_header,
            canonical_uri,
        }
    } else {
        resolve_s3_target(
            base_endpoint,
            Some(bucket),
            Some(key),
            force_path_style,
            &[],
        )?
    };

    let mut params: Vec<(String, String)> = Vec::with_capacity(6 + extra_query.len());
    params.push((
        "X-Amz-Algorithm".to_string(),
        "AWS4-HMAC-SHA256".to_string(),
    ));
    params.push((
        "X-Amz-Credential".to_string(),
        format!("{access_key}/{scope}"),
    ));
    params.push(("X-Amz-Date".to_string(), amz_date.clone()));
    params.push((
        "X-Amz-Expires".to_string(),
        expires_secs.clamp(1, 604_800).to_string(),
    ));
    params.push(("X-Amz-SignedHeaders".to_string(), "host".to_string()));
    if let Some(tok) = session_token.filter(|s| !s.is_empty()) {
        params.push(("X-Amz-Security-Token".to_string(), tok.to_string()));
    }
    params.extend(extra_query.iter().cloned());

    let canonical_qs = canonical_query_string(&params);
    let canonical_headers = format!("host:{}\n", target.host_header);
    let canonical_request = format!(
        "{}\n{}\n{}\n{}\nhost\nUNSIGNED-PAYLOAD",
        method.to_ascii_uppercase(),
        target.canonical_uri,
        canonical_qs,
        canonical_headers
    );
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );
    let signing_key = derive_s3_signing_key(secret_key, &date_stamp, region);
    let signature = hex::encode(hmac_sha256(&signing_key, string_to_sign.as_bytes()));

    let mut out = target.url;
    let final_qs = format!("{canonical_qs}&X-Amz-Signature={signature}");
    out.set_query(Some(&final_qs));
    Ok(out.to_string())
}

fn collapse_whitespace(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    #[test]
    fn matches_aws_official_sigv4_presigned_url_vector() {
        // Official AWS S3 SigV4 docs example ("Example: GET Object using query parameters").
        let now = Utc.with_ymd_and_hms(2013, 5, 24, 0, 0, 0).unwrap();
        let endpoint = Url::parse("https://s3.amazonaws.com").unwrap();
        let signed = presign_s3_url(
            &endpoint,
            "examplebucket",
            "test.txt",
            false,
            "GET",
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            None,
            "us-east-1",
            86400,
            None,
            &[],
            now,
        )
        .unwrap();

        assert!(signed.starts_with("https://examplebucket.s3.amazonaws.com/test.txt?"));
        assert!(signed.contains(
            "X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
        ));
    }
}
