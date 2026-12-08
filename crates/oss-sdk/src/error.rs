use quick_xml::Reader;
use quick_xml::events::Event;
use thiserror::Error;

use crate::xml::append_xml_text_event;

/// Unified result type for `oss-sdk` operations.
pub type SdkResult<T> = Result<T, SdkError>;

/// Structured errors returned by storage drivers, transfer tasks, and sync engines.
#[derive(Debug, Error)]
pub enum SdkError {
    /// Invalid or rejected credentials / request signature.
    #[error("Authentication failed: {0}")]
    Auth(String),

    /// Caller lacks permission for the requested resource or operation.
    #[error("Permission denied: {0}")]
    Permission(String),

    /// Cross-origin resource sharing configuration error or rejection.
    #[error("CORS error: {0}")]
    Cors(String),

    /// Target bucket or object does not exist.
    #[error("Not found: {0}")]
    NotFound(String),

    /// Conflict such as non-empty bucket deletion, existing target, or overwrite disallowed.
    #[error("Conflict: {0}")]
    Conflict(String),

    /// Invalid account profile, endpoint URL, proxy syntax, or caller argument.
    #[error("Invalid configuration: {0}")]
    InvalidConfig(String),

    /// Operation was cancelled via a `CancellationToken` or user pause/abort.
    #[error("Operation cancelled")]
    Cancelled,

    /// Response XML payload could not be parsed.
    #[error("XML parse error: {0}")]
    XmlParse(String),

    /// Server returned a non-success HTTP status with structured metadata.
    #[error("HTTP {status}: {message}")]
    Http {
        /// HTTP status code.
        status: u16,
        /// Cloud error code (for example `NoSuchKey` or `AccessDenied`).
        code: Option<String>,
        /// Human-readable server message.
        message: String,
        /// Provider request trace identifier, if returned.
        request_id: Option<String>,
    },

    /// Underlying HTTP transport / TLS / DNS error.
    #[error("Network error: {0}")]
    Transport(#[from] reqwest::Error),

    /// Local filesystem I/O error.
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    /// URL parsing failure.
    #[error("Invalid URL: {0}")]
    Url(#[from] url::ParseError),
}

impl SdkError {
    /// Returns `true` when the failure was triggered by cancellation.
    pub fn is_cancelled(&self) -> bool {
        matches!(self, Self::Cancelled)
    }

    /// Parses an S3 or Aliyun OSS XML error response body and maps known codes cleanly.
    pub fn from_http_response(status: u16, body: &str, request_id_header: Option<String>) -> Self {
        let parsed = parse_xml_error(body);
        let code = parsed.code;
        let message = parsed
            .message
            .or_else(|| {
                let trimmed = body.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.chars().take(400).collect())
                }
            })
            .unwrap_or_else(|| format!("Server returned HTTP {status}"));
        let request_id = parsed.request_id.or(request_id_header);

        match code.as_deref() {
            Some(
                "SignatureDoesNotMatch"
                | "InvalidAccessKeyId"
                | "InvalidSecurityToken"
                | "ExpiredToken"
                | "MissingSecurityHeader",
            ) => Self::Auth(format_code_msg(code.as_deref(), &message)),
            Some("AccessDenied" | "AccountProblem" | "Unauthorized") => {
                Self::Permission(format_code_msg(code.as_deref(), &message))
            }
            Some("NoSuchBucket" | "NoSuchKey" | "NoSuchUpload" | "NoSuchCORSConfiguration") => {
                Self::NotFound(format_code_msg(code.as_deref(), &message))
            }
            Some(
                "BucketAlreadyExists"
                | "BucketAlreadyOwnedByYou"
                | "BucketNotEmpty"
                | "PreconditionFailed"
                | "InvalidPartOrder",
            ) => Self::Conflict(format_code_msg(code.as_deref(), &message)),
            _ if status == 401 => Self::Auth(format_code_msg(code.as_deref(), &message)),
            _ if status == 403 => Self::Permission(format_code_msg(code.as_deref(), &message)),
            _ if status == 404 => Self::NotFound(format_code_msg(code.as_deref(), &message)),
            _ if status == 409 || status == 412 => {
                Self::Conflict(format_code_msg(code.as_deref(), &message))
            }
            _ => Self::Http {
                status,
                code,
                message,
                request_id,
            },
        }
    }
}

fn format_code_msg(code: Option<&str>, message: &str) -> String {
    match code {
        Some(c) if !message.contains(c) => format!("{c}: {message}"),
        _ => message.to_string(),
    }
}

#[derive(Default)]
struct ParsedXmlError {
    code: Option<String>,
    message: Option<String>,
    request_id: Option<String>,
    endpoint: Option<String>,
}

/// Extracts `<Endpoint>` from an Aliyun OSS redirect / cross-region XML error payload, if any.
pub fn extract_xml_error_endpoint(xml: &str) -> Option<String> {
    parse_xml_error(xml)
        .endpoint
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn parse_xml_error(xml: &str) -> ParsedXmlError {
    let mut reader = Reader::from_str(xml);
    let mut out = ParsedXmlError::default();
    let mut current_tag = String::new();
    let mut text_buf = String::new();
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                current_tag = e.name().as_ref().to_string();
                text_buf.clear();
            }
            Ok(ev @ (Event::Text(_) | Event::CData(_) | Event::GeneralRef(_))) => {
                let _ = append_xml_text_event(&mut text_buf, &ev);
            }
            Ok(Event::End(_)) => {
                let text = text_buf.trim().to_string();
                if !text.is_empty() {
                    match current_tag.as_str() {
                        "Code" if out.code.is_none() => out.code = Some(text),
                        "Message" if out.message.is_none() => out.message = Some(text),
                        "RequestId" if out.request_id.is_none() => out.request_id = Some(text),
                        "Endpoint" if out.endpoint.is_none() => out.endpoint = Some(text),
                        _ => {}
                    }
                }
                current_tag.clear();
                text_buf.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_s3_and_aliyun_error_xml() {
        let body = r#"<?xml version="1.0" encoding="UTF-8"?>
<Error>
  <Code>SignatureDoesNotMatch</Code>
  <Message>The request signature we calculated does not match the signature you provided.</Message>
  <RequestId>65A9F1234</RequestId>
</Error>"#;
        let err = SdkError::from_http_response(403, body, None);
        assert!(matches!(err, SdkError::Auth(_)));
        assert!(err.to_string().contains("SignatureDoesNotMatch"));
    }

    #[test]
    fn maps_no_such_key_to_not_found() {
        let body = r#"<Error><Code>NoSuchKey</Code><Message>Missing object</Message></Error>"#;
        let err = SdkError::from_http_response(404, body, Some("req-1".to_string()));
        assert!(matches!(err, SdkError::NotFound(_)));
    }
}
