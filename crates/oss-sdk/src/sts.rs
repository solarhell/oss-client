use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, RwLock};

use chrono::{DateTime, Duration, Utc};
use hmac::{Hmac, KeyInit, Mac};
use quick_xml::Reader;
use quick_xml::events::Event;
use reqwest::Client;
use sha2::Sha256;
use url::Url;

use crate::crc64::sha256_hex;
use crate::error::{SdkError, SdkResult};
use crate::model::AccountProfile;
use crate::signer::{canonical_query_string, encode_component};
use crate::xml::{append_xml_text_event, local_name};

type HmacSha256 = Hmac<Sha256>;

static NONCE_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Temporary STS credentials obtained via Aliyun STS `AssumeRole`.
#[derive(Debug, Clone)]
pub struct StsCredentials {
    /// Temporary `STS.*` AccessKeyId.
    pub access_key_id: String,
    /// Temporary AccessKeySecret.
    pub access_key_secret: String,
    /// Temporary SecurityToken (`x-oss-security-token`).
    pub security_token: String,
    /// ISO8601 expiration timestamp returned by STS.
    pub expiration: Option<String>,
    /// Parsed UTC expiration timestamp for cache eviction.
    pub expires_at: Option<DateTime<Utc>>,
}

static STS_CACHE: LazyLock<RwLock<HashMap<String, StsCredentials>>> =
    LazyLock::new(|| RwLock::new(HashMap::new()));

fn sts_cache_key(profile: &AccountProfile) -> String {
    format!(
        "{}|{}|{}|{}",
        profile.access_key.trim(),
        profile.ram_role_arn.as_deref().unwrap_or("").trim(),
        profile.ram_external_id.as_deref().unwrap_or("").trim(),
        normalize_sts_region(profile),
    )
}

/// Resolves the STS regional host suffix (for example `"cn-hangzhou"` from `"oss-cn-hangzhou"`).
pub fn normalize_sts_region(profile: &AccountProfile) -> String {
    let raw = profile
        .sts_region
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| profile.aliyun_signing_region());
    raw.strip_prefix("oss-").unwrap_or(&raw).to_string()
}

/// Returns non-expired cached STS credentials synchronously (used by `presign_url`).
pub fn peek_cached_sts(profile: &AccountProfile) -> Option<StsCredentials> {
    let role_arn = profile.ram_role_arn.as_deref()?.trim();
    if role_arn.is_empty() {
        return None;
    }
    let key = sts_cache_key(profile);
    let cache = STS_CACHE.read().ok()?;
    let entry = cache.get(&key)?;
    let fresh = match entry.expires_at {
        Some(exp) => exp - Duration::seconds(60) > Utc::now(),
        None => true,
    };
    fresh.then(|| entry.clone())
}

/// Resolves active credentials for an Aliyun profile: assumes RAM Role via STS when
/// `ram_role_arn` is configured, otherwise uses static AK/SK and optional STS `session_token`.
pub async fn resolve_assumed_credentials(
    client: &Client,
    profile: &AccountProfile,
) -> SdkResult<(String, String, Option<String>)> {
    let role_arn = profile
        .ram_role_arn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let Some(_) = role_arn else {
        return Ok((
            profile.access_key.clone(),
            profile.secret_key.clone(),
            profile.session_token.clone(),
        ));
    };

    let key = sts_cache_key(profile);
    if let Ok(cache) = STS_CACHE.read()
        && let Some(entry) = cache.get(&key)
    {
        let fresh = match entry.expires_at {
            Some(exp) => exp - Duration::seconds(300) > Utc::now(),
            None => true,
        };
        if fresh {
            return Ok((
                entry.access_key_id.clone(),
                entry.access_key_secret.clone(),
                Some(entry.security_token.clone()),
            ));
        }
    }

    let sts_region = normalize_sts_region(profile);
    let endpoint = format!("https://sts.{sts_region}.aliyuncs.com/");
    let creds = assume_role_against_url(client, &endpoint, profile).await?;
    if let Ok(mut cache) = STS_CACHE.write() {
        cache.insert(key, creds.clone());
    }
    Ok((
        creds.access_key_id,
        creds.access_key_secret,
        Some(creds.security_token),
    ))
}

/// Calls Aliyun STS `AssumeRole` against `sts_base_url` signed with `ACS3-HMAC-SHA256`.
pub async fn assume_role_against_url(
    client: &Client,
    sts_base_url: &str,
    profile: &AccountProfile,
) -> SdkResult<StsCredentials> {
    let role_arn = profile
        .ram_role_arn
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| SdkError::InvalidConfig("RAM Role ARN is required".to_string()))?;

    let session_name = profile
        .ram_session_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("oss-client");

    let mut url = Url::parse(sts_base_url)?;
    url.set_path("/");

    let mut query = vec![
        ("RoleArn".to_string(), role_arn.to_string()),
        ("RoleSessionName".to_string(), session_name.to_string()),
        ("DurationSeconds".to_string(), "3600".to_string()),
        ("Format".to_string(), "XML".to_string()),
    ];
    if let Some(ext_id) = profile
        .ram_external_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        query.push(("ExternalId".to_string(), ext_id.to_string()));
    }

    let canonical_query = canonical_query_string(&query);
    let raw_qs = query
        .iter()
        .map(|(k, v)| format!("{}={}", encode_component(k), encode_component(v)))
        .collect::<Vec<_>>()
        .join("&");
    url.set_query(Some(&raw_qs));

    let host_header = match url.port() {
        Some(p) => format!("{}:{p}", url.host_str().unwrap_or_default()),
        None => url.host_str().unwrap_or_default().to_string(),
    };

    let now = Utc::now();
    let acs_date = now.format("%Y-%m-%dT%H:%M:%SZ").to_string();
    let seq = NONCE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nonce = format!("{}{}", now.timestamp_millis(), seq);
    let payload_hash = sha256_hex(b"");

    let mut signed_map: BTreeMap<String, String> = BTreeMap::new();
    signed_map.insert("host".to_string(), host_header.clone());
    signed_map.insert("x-acs-action".to_string(), "AssumeRole".to_string());
    signed_map.insert("x-acs-content-sha256".to_string(), payload_hash.clone());
    signed_map.insert("x-acs-date".to_string(), acs_date.clone());
    signed_map.insert("x-acs-signature-nonce".to_string(), nonce.clone());
    signed_map.insert("x-acs-version".to_string(), "2015-04-01".to_string());

    let canonical_headers = signed_map
        .iter()
        .map(|(k, v)| format!("{k}:{v}\n"))
        .collect::<String>();
    let signed_headers = signed_map.keys().cloned().collect::<Vec<_>>().join(";");

    let canonical_request = format!(
        "POST\n/\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );
    let string_to_sign = format!(
        "ACS3-HMAC-SHA256\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let mut mac = HmacSha256::new_from_slice(profile.secret_key.as_bytes())
        .map_err(|e| SdkError::InvalidConfig(format!("Invalid secret key: {e}")))?;
    mac.update(string_to_sign.as_bytes());
    let signature = hex::encode(mac.finalize().into_bytes());

    let auth_header = format!(
        "ACS3-HMAC-SHA256 Credential={},SignedHeaders={signed_headers},Signature={signature}",
        profile.access_key.trim()
    );

    let resp = client
        .post(url)
        .header("host", host_header)
        .header("x-acs-action", "AssumeRole")
        .header("x-acs-version", "2015-04-01")
        .header("x-acs-date", acs_date)
        .header("x-acs-signature-nonce", nonce)
        .header("x-acs-content-sha256", payload_hash)
        .header("authorization", auth_header)
        .send()
        .await?;

    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(SdkError::from_http_response(status.as_u16(), &body, None));
    }

    parse_assume_role_xml(&body)
}

/// Parses XML `<AssumeRoleResponse>` payload returned by Aliyun STS.
pub fn parse_assume_role_xml(xml: &str) -> SdkResult<StsCredentials> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut in_creds = false;
    let mut current_tag = String::new();
    let mut text_buf = String::new();

    let mut ak = String::new();
    let mut sk = String::new();
    let mut token = String::new();
    let mut expiration: Option<String> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Credentials" {
                    in_creds = true;
                } else if in_creds {
                    current_tag = name;
                }
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) if in_creds => {
                append_xml_text_event(&mut text_buf, &ev)?;
            }
            Ok(Event::End(e)) => {
                let name = local_name(e.name().as_ref());
                if name == "Credentials" {
                    in_creds = false;
                } else if in_creds && name == current_tag {
                    let val = std::mem::take(&mut text_buf).trim().to_string();
                    match current_tag.as_str() {
                        "AccessKeyId" => ak = val,
                        "AccessKeySecret" => sk = val,
                        "SecurityToken" => token = val,
                        "Expiration" if !val.is_empty() => expiration = Some(val),
                        _ => {}
                    }
                }
                current_tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(SdkError::XmlParse(e.to_string())),
            _ => {}
        }
        buf.clear();
    }

    if ak.is_empty() || sk.is_empty() || token.is_empty() {
        return Err(SdkError::Auth(
            "STS AssumeRole response missing temporary credentials".to_string(),
        ));
    }

    let expires_at = expiration
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.with_timezone(&Utc));

    Ok(StsCredentials {
        access_key_id: ak,
        access_key_secret: sk,
        security_token: token,
        expiration,
        expires_at,
    })
}
