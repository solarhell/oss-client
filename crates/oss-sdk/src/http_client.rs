use std::time::Duration;

use reqwest::{Client, Proxy};

use crate::error::{SdkError, SdkResult};

/// Builds a configured async `reqwest::Client` respecting optional proxy overrides.
///
/// Proxy syntax supports:
/// - `None` or `Some("system")` / `Some("")`: use OS / environment proxy settings;
/// - `Some("direct")` / `Some("none")`: bypass proxies explicitly;
/// - Explicit proxy URLs such as `http://127.0.0.1:7890` or `socks5://127.0.0.1:1080`.
pub fn build_http_client(proxy_url: Option<&str>) -> SdkResult<Client> {
    let mut builder = Client::builder()
        .user_agent("oss-client/2.0 (nsh-native-rust)")
        .connect_timeout(Duration::from_secs(15))
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_keepalive(Duration::from_secs(30));

    if let Some(raw) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
        match raw.to_ascii_lowercase().as_str() {
            "system" => {}
            "direct" | "none" => {
                builder = builder.no_proxy();
            }
            _ => {
                let proxy = Proxy::all(raw).map_err(|e| {
                    SdkError::InvalidConfig(format!("Invalid proxy URL `{raw}`: {e}"))
                })?;
                builder = builder.proxy(proxy);
            }
        }
    }

    Ok(builder.build()?)
}

/// Parses standard RFC2822 / RFC3339 timestamps returned by S3 and Aliyun OSS into epoch ms.
pub fn parse_timestamp_ms(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp_millis());
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc2822(s) {
        return Some(dt.timestamp_millis());
    }
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.fZ") {
        return Some(dt.and_utc().timestamp_millis());
    }
    None
}
