use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use reqwest::Method;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use sha2::Sha256;
use url::Url;

use crate::crc64::sha256_hex;
use crate::error::{SdkError, SdkResult};
use crate::signer::{encode_component, encode_uri_path};

type HmacSha256 = Hmac<Sha256>;

/// Host, HTTP URL, and canonical OSS V4 URI resource path.
#[derive(Debug, Clone)]
pub struct ResolvedOssTarget {
    /// Complete HTTP URL to connect to.
    pub url: Url,
    /// Host header value (`host[:port]`).
    pub host_header: String,
    /// Canonical URI resource string required by OSS V4 (`/` or `/<bucket>/` or `/<bucket>/<key>`).
    pub canonical_uri: String,
}

/// Resolves target URL, HTTP Host, and Aliyun OSS V4 CanonicalURI.
///
/// Notice OSS V4 requires `/<bucket>/` or `/<bucket>/<encoded_key>` as CanonicalURI
/// even when virtual-hosted style `<bucket>.oss-<region>.aliyuncs.com` or custom CNAME is active!
pub fn resolve_oss_target(
    base_endpoint: &Url,
    bucket: Option<&str>,
    object_key: Option<&str>,
    custom_domain: Option<&str>,
    query: &[(String, String)],
) -> SdkResult<ResolvedOssTarget> {
    let custom_url = custom_domain
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|raw| {
            let with_scheme = if raw.contains("://") {
                raw.to_string()
            } else {
                format!("https://{raw}")
            };
            Url::parse(&with_scheme)
        })
        .transpose()?;

    let mut url = if let Some(cu) = custom_url {
        cu
    } else {
        base_endpoint.clone()
    };

    let base_host = url
        .host_str()
        .ok_or_else(|| SdkError::InvalidConfig("OSS endpoint missing host".to_string()))?
        .to_string();
    let is_ip = base_host
        .trim_matches(|c| c == '[' || c == ']')
        .parse::<std::net::IpAddr>()
        .is_ok();

    let (http_path, canonical_uri) = match (bucket, object_key) {
        (None, _) => ("/".to_string(), "/".to_string()),
        (Some(b), None) => {
            let encoded_b = encode_component(b);
            let http_path = if custom_domain.is_none() && !is_ip {
                url.set_host(Some(&format!("{b}.{base_host}")))?;
                "/".to_string()
            } else if custom_domain.is_none() && is_ip {
                format!("/{encoded_b}/")
            } else {
                "/".to_string()
            };
            (http_path, format!("/{encoded_b}/"))
        }
        (Some(b), Some(key)) => {
            let encoded_b = encode_component(b);
            let trimmed_key = key.trim_start_matches('/');
            let encoded_key = encode_uri_path(trimmed_key);
            let http_path = if custom_domain.is_none() && !is_ip {
                url.set_host(Some(&format!("{b}.{base_host}")))?;
                format!("/{encoded_key}")
            } else if custom_domain.is_none() && is_ip {
                format!("/{encoded_b}/{encoded_key}")
            } else {
                format!("/{encoded_key}")
            };
            (http_path, format!("/{encoded_b}/{encoded_key}"))
        }
    };

    url.set_path(&http_path);
    if query.is_empty() {
        url.set_query(None);
    } else {
        let qs = query
            .iter()
            .map(|(k, v)| {
                if v.is_empty() {
                    encode_component(k)
                } else {
                    format!("{}={}", encode_component(k), encode_component(v))
                }
            })
            .collect::<Vec<_>>()
            .join("&");
        url.set_query(Some(&qs));
    }

    let host_header = match url.port() {
        Some(p) => format!("{}:{p}", url.host_str().unwrap_or_default()),
        None => url.host_str().unwrap_or_default().to_string(),
    };

    Ok(ResolvedOssTarget {
        url,
        host_header,
        canonical_uri,
    })
}

/// Derives Aliyun OSS V4 signing key using `"aliyun_v4" + secret_key`.
pub fn derive_oss_v4_signing_key(secret_key: &str, date_stamp: &str, region: &str) -> Vec<u8> {
    let k_date = hmac_sha256(
        format!("aliyun_v4{secret_key}").as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"oss");
    hmac_sha256(&k_service, b"aliyun_v4_request")
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC key accepts any size");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

/// Formats CanonicalQueryString according to Aliyun OSS V4 specification:
/// parameters with empty values omit `=` (e.g. `bucketInfo`, `acl`, `cname`),
/// matching `resolve_oss_target`'s HTTP query string.
pub fn oss_v4_canonical_query_string(params: &[(String, String)]) -> String {
    let mut encoded: Vec<(String, String)> = params
        .iter()
        .map(|(k, v)| (encode_component(k), encode_component(v)))
        .collect();
    encoded.sort();
    encoded
        .into_iter()
        .map(|(k, v)| if v.is_empty() { k } else { format!("{k}={v}") })
        .collect::<Vec<_>>()
        .join("&")
}

/// Parameters for header-based Aliyun `OSS4-HMAC-SHA256` request signing.
pub struct OssV4SignParams<'a> {
    pub method: &'a Method,
    pub target: &'a ResolvedOssTarget,
    pub query: &'a [(String, String)],
    pub extra_headers: &'a [(&'a str, &'a str)],
    pub access_key: &'a str,
    pub secret_key: &'a str,
    pub session_token: Option<&'a str>,
    /// OSS V4 signing region (`cn-hangzhou`, NOT `oss-cn-hangzhou`).
    pub region: &'a str,
    pub now: DateTime<Utc>,
}

/// Signs headers for Aliyun OSS REST API using `OSS4-HMAC-SHA256`.
pub fn sign_oss_v4_headers(params: OssV4SignParams<'_>) -> SdkResult<HeaderMap> {
    let oss_date = params.now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = params.now.format("%Y%m%d").to_string();

    let mut signed_map: BTreeMap<String, String> = BTreeMap::new();
    let mut additional_names: BTreeMap<String, ()> = BTreeMap::new();

    signed_map.insert("host".to_string(), params.target.host_header.clone());
    additional_names.insert("host".to_string(), ());
    signed_map.insert(
        "x-oss-content-sha256".to_string(),
        "UNSIGNED-PAYLOAD".to_string(),
    );
    signed_map.insert("x-oss-date".to_string(), oss_date.clone());
    if let Some(tok) = params.session_token.filter(|s| !s.is_empty()) {
        signed_map.insert("x-oss-security-token".to_string(), tok.trim().to_string());
    }

    for (k, v) in params.extra_headers {
        let lower = k.to_ascii_lowercase();
        let cleaned = v.trim().to_string();
        signed_map.insert(lower.clone(), cleaned);
        // Aliyun V4 treats x-oss-*, content-type, content-md5 as default canonical headers;
        // any other signed header (such as `host` or `range`) belongs in `AdditionalHeaders`.
        if !lower.starts_with("x-oss-") && lower != "content-type" && lower != "content-md5" {
            additional_names.insert(lower, ());
        }
    }

    let additional_headers = additional_names
        .keys()
        .cloned()
        .collect::<Vec<_>>()
        .join(";");

    let mut canonical_headers_str = String::new();
    for (k, v) in &signed_map {
        canonical_headers_str.push_str(k);
        canonical_headers_str.push(':');
        canonical_headers_str.push_str(v);
        canonical_headers_str.push('\n');
    }

    let canonical_qs = oss_v4_canonical_query_string(params.query);
    let canonical_request = format!(
        "{}\n{}\n{}\n{}\n{}\nUNSIGNED-PAYLOAD",
        params.method.as_str(),
        params.target.canonical_uri,
        canonical_qs,
        canonical_headers_str,
        additional_headers
    );

    let scope = format!("{date_stamp}/{}/oss/aliyun_v4_request", params.region);
    let string_to_sign = format!(
        "OSS4-HMAC-SHA256\n{oss_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let signing_key = derive_oss_v4_signing_key(params.secret_key, &date_stamp, params.region);
    let signature = hex::encode(hmac_sha256(&signing_key, string_to_sign.as_bytes()));

    let authorization = format!(
        "OSS4-HMAC-SHA256 Credential={}/{},AdditionalHeaders={},Signature={}",
        params.access_key, scope, additional_headers, signature
    );

    let mut headers = HeaderMap::new();
    for (k, v) in &signed_map {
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

/// Generates an Aliyun OSS V4 presigned URL (`OSS4-HMAC-SHA256`), including optional custom CNAME domain.
#[allow(clippy::too_many_arguments)]
pub fn presign_oss_v4_url(
    base_endpoint: &Url,
    bucket: &str,
    key: &str,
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
    let oss_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let scope = format!("{date_stamp}/{region}/oss/aliyun_v4_request");

    let target = resolve_oss_target(base_endpoint, Some(bucket), Some(key), custom_domain, &[])?;

    let mut params: Vec<(String, String)> = Vec::with_capacity(6 + extra_query.len());
    params.push((
        "x-oss-signature-version".to_string(),
        "OSS4-HMAC-SHA256".to_string(),
    ));
    params.push((
        "x-oss-credential".to_string(),
        format!("{access_key}/{scope}"),
    ));
    params.push(("x-oss-date".to_string(), oss_date.clone()));
    params.push((
        "x-oss-expires".to_string(),
        expires_secs.clamp(1, 604_800).to_string(),
    ));
    params.push(("x-oss-additional-headers".to_string(), "host".to_string()));
    if let Some(tok) = session_token.filter(|s| !s.is_empty()) {
        params.push(("x-oss-security-token".to_string(), tok.to_string()));
    }
    params.extend(extra_query.iter().cloned());

    let canonical_qs = oss_v4_canonical_query_string(&params);
    let canonical_headers = format!("host:{}\n", target.host_header);
    let canonical_request = format!(
        "{}\n{}\n{}\n{}\nhost\nUNSIGNED-PAYLOAD",
        method.to_ascii_uppercase(),
        target.canonical_uri,
        canonical_qs,
        canonical_headers
    );
    let string_to_sign = format!(
        "OSS4-HMAC-SHA256\n{oss_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let signing_key = derive_oss_v4_signing_key(secret_key, &date_stamp, region);
    let signature = hex::encode(hmac_sha256(&signing_key, string_to_sign.as_bytes()));

    let mut out = target.url;
    let final_qs = format!("{canonical_qs}&x-oss-signature={signature}");
    out.set_query(Some(&final_qs));
    Ok(out.to_string())
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    #[test]
    fn resolves_aliyun_canonical_uri_with_custom_domain() {
        let endpoint = Url::parse("https://oss-cn-hangzhou.aliyuncs.com").unwrap();
        let target = resolve_oss_target(
            &endpoint,
            Some("my-bucket"),
            Some("dir name/hello world.png"),
            Some("cdn.example.com"),
            &[],
        )
        .unwrap();

        assert_eq!(target.host_header, "cdn.example.com");
        assert_eq!(
            target.canonical_uri,
            "/my-bucket/dir%20name/hello%20world.png"
        );
        assert_eq!(
            target.url.as_str(),
            "https://cdn.example.com/dir%20name/hello%20world.png"
        );
    }

    #[test]
    fn generates_deterministic_oss_v4_presigned_url() {
        let now = Utc.with_ymd_and_hms(2026, 12, 7, 12, 0, 0).unwrap();
        let endpoint = Url::parse("https://oss-cn-hangzhou.aliyuncs.com").unwrap();
        let url = presign_oss_v4_url(
            &endpoint,
            "demo-bucket",
            "folder/file.txt",
            "GET",
            "LTAI5tTestKey",
            "TestSecretKeyValue",
            None,
            "cn-hangzhou",
            3600,
            None,
            &[],
            now,
        )
        .unwrap();

        assert!(
            url.starts_with("https://demo-bucket.oss-cn-hangzhou.aliyuncs.com/folder/file.txt?")
        );
        assert!(url.contains("x-oss-signature-version=OSS4-HMAC-SHA256"));
        assert!(url.contains(
            "x-oss-credential=LTAI5tTestKey%2F20261207%2Fcn-hangzhou%2Foss%2Faliyun_v4_request"
        ));
        assert!(url.contains("x-oss-signature="));
    }

    #[test]
    fn canonical_query_omits_equals_for_empty_subresource_flags() {
        let qs = oss_v4_canonical_query_string(&[
            ("bucketInfo".into(), String::new()),
            ("prefix".into(), "a/b".into()),
        ]);
        assert_eq!(qs, "bucketInfo&prefix=a%2Fb");
    }
}
