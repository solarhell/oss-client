use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use url::Url;

use crate::error::{SdkError, SdkResult};

/// Supported cloud object storage provider backends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    /// Alibaba Cloud Object Storage Service (`OSS4-HMAC-SHA256` native REST API).
    #[serde(rename = "aliyun")]
    AliyunOss,
    /// Cloudflare R2 (S3-compatible SigV4).
    #[serde(rename = "r2")]
    CloudflareR2,
    /// Volcengine Torch Object Storage (S3-compatible SigV4).
    #[serde(rename = "tos")]
    VolcengineTos,
    /// Amazon S3 (AWS SigV4).
    #[serde(rename = "aws")]
    AwsS3,
    /// Tencent Cloud Object Storage (S3-compatible SigV4).
    #[serde(rename = "cos")]
    TencentCos,
    /// Qiniu Kodo (S3-compatible SigV4).
    #[serde(rename = "kodo")]
    QiniuKodo,
    /// MinIO, RustFS, Ceph RGW, or any custom S3-compatible endpoint.
    #[serde(rename = "custom_s3")]
    CustomS3,
}

impl ProviderKind {
    /// All built-in providers in UI selector order.
    pub fn all() -> &'static [ProviderKind] {
        &[
            Self::AliyunOss,
            Self::CloudflareR2,
            Self::VolcengineTos,
            Self::AwsS3,
            Self::TencentCos,
            Self::QiniuKodo,
            Self::CustomS3,
        ]
    }

    /// Metadata preset for this provider.
    pub const fn preset(self) -> ProviderPreset {
        const ALIYUN_REGIONS: &[RegionPreset] = &[
            RegionPreset::new("oss-cn-hangzhou", "Hangzhou (East China 1)"),
            RegionPreset::new("oss-cn-shanghai", "Shanghai (East China 2)"),
            RegionPreset::new("oss-cn-qingdao", "Qingdao (North China 1)"),
            RegionPreset::new("oss-cn-beijing", "Beijing (North China 2)"),
            RegionPreset::new("oss-cn-zhangjiakou", "Zhangjiakou (North China 3)"),
            RegionPreset::new("oss-cn-huhehaote", "Hohhot (North China 5)"),
            RegionPreset::new("oss-cn-wulanchabu", "Ulanqab (North China 6)"),
            RegionPreset::new("oss-cn-shenzhen", "Shenzhen (South China 1)"),
            RegionPreset::new("oss-cn-heyuan", "Heyuan (South China 2)"),
            RegionPreset::new("oss-cn-guangzhou", "Guangzhou (South China 3)"),
            RegionPreset::new("oss-cn-chengdu", "Chengdu (Southwest 1)"),
            RegionPreset::new("oss-cn-hongkong", "Hong Kong"),
            RegionPreset::new("oss-ap-southeast-1", "Singapore"),
            RegionPreset::new("oss-ap-southeast-3", "Kuala Lumpur"),
            RegionPreset::new("oss-ap-southeast-5", "Jakarta"),
            RegionPreset::new("oss-ap-southeast-7", "Bangkok"),
            RegionPreset::new("oss-ap-northeast-1", "Tokyo"),
            RegionPreset::new("oss-us-west-1", "Silicon Valley"),
            RegionPreset::new("oss-us-east-1", "Virginia"),
            RegionPreset::new("oss-eu-central-1", "Frankfurt"),
            RegionPreset::new("oss-eu-west-1", "London"),
        ];
        const R2_REGIONS: &[RegionPreset] = &[
            RegionPreset::new("auto", "Automatic (Global)"),
            RegionPreset::new("wnam", "Western North America"),
            RegionPreset::new("enam", "Eastern North America"),
            RegionPreset::new("weur", "Western Europe"),
            RegionPreset::new("eeur", "Eastern Europe"),
            RegionPreset::new("apac", "Asia Pacific"),
        ];
        const TOS_REGIONS: &[RegionPreset] = &[
            RegionPreset::new("cn-beijing", "Beijing (North China 2)"),
            RegionPreset::new("cn-shanghai", "Shanghai (East China 2)"),
            RegionPreset::new("cn-guangzhou", "Guangzhou (South China 1)"),
            RegionPreset::new("cn-hongkong", "Hong Kong"),
            RegionPreset::new("ap-southeast-1", "Johor"),
            RegionPreset::new("ap-southeast-3", "Jakarta"),
        ];
        const AWS_REGIONS: &[RegionPreset] = &[
            RegionPreset::new("us-east-1", "US East (N. Virginia)"),
            RegionPreset::new("us-east-2", "US East (Ohio)"),
            RegionPreset::new("us-west-1", "US West (N. California)"),
            RegionPreset::new("us-west-2", "US West (Oregon)"),
            RegionPreset::new("ap-northeast-1", "Asia Pacific (Tokyo)"),
            RegionPreset::new("ap-northeast-2", "Asia Pacific (Seoul)"),
            RegionPreset::new("ap-southeast-1", "Asia Pacific (Singapore)"),
            RegionPreset::new("ap-southeast-2", "Asia Pacific (Sydney)"),
            RegionPreset::new("ap-east-1", "Asia Pacific (Hong Kong)"),
            RegionPreset::new("eu-west-1", "Europe (Ireland)"),
            RegionPreset::new("eu-central-1", "Europe (Frankfurt)"),
        ];
        const COS_REGIONS: &[RegionPreset] = &[
            RegionPreset::new("ap-beijing", "Beijing"),
            RegionPreset::new("ap-nanjing", "Nanjing"),
            RegionPreset::new("ap-shanghai", "Shanghai"),
            RegionPreset::new("ap-guangzhou", "Guangzhou"),
            RegionPreset::new("ap-chengdu", "Chengdu"),
            RegionPreset::new("ap-chongqing", "Chongqing"),
            RegionPreset::new("ap-hongkong", "Hong Kong"),
            RegionPreset::new("ap-singapore", "Singapore"),
            RegionPreset::new("ap-tokyo", "Tokyo"),
        ];
        const KODO_REGIONS: &[RegionPreset] = &[
            RegionPreset::new("cn-east-1", "East China - Zhejiang (z0)"),
            RegionPreset::new("cn-east-2", "East China - Zhejiang 2"),
            RegionPreset::new("cn-north-1", "North China - Hebei (z1)"),
            RegionPreset::new("cn-south-1", "South China - Guangdong (z2)"),
            RegionPreset::new("us-north-1", "North America (na0)"),
            RegionPreset::new("ap-southeast-1", "Singapore (as0)"),
            RegionPreset::new("ap-northeast-1", "Tokyo"),
        ];
        const CUSTOM_REGIONS: &[RegionPreset] =
            &[RegionPreset::new("us-east-1", "Default (us-east-1)")];

        match self {
            Self::AliyunOss => ProviderPreset {
                kind: self,
                id: "aliyun",
                display_name: "Aliyun OSS",
                default_region: "oss-cn-hangzhou",
                default_force_path_style: false,
                needs_account_id: false,
                supports_aliyun_extensions: true,
                regions: ALIYUN_REGIONS,
            },
            Self::CloudflareR2 => ProviderPreset {
                kind: self,
                id: "r2",
                display_name: "Cloudflare R2",
                default_region: "auto",
                default_force_path_style: true,
                needs_account_id: true,
                supports_aliyun_extensions: false,
                regions: R2_REGIONS,
            },
            Self::VolcengineTos => ProviderPreset {
                kind: self,
                id: "tos",
                display_name: "Volcengine TOS",
                default_region: "cn-beijing",
                default_force_path_style: false,
                needs_account_id: false,
                supports_aliyun_extensions: false,
                regions: TOS_REGIONS,
            },
            Self::AwsS3 => ProviderPreset {
                kind: self,
                id: "aws",
                display_name: "AWS S3",
                default_region: "us-east-1",
                default_force_path_style: false,
                needs_account_id: false,
                supports_aliyun_extensions: false,
                regions: AWS_REGIONS,
            },
            Self::TencentCos => ProviderPreset {
                kind: self,
                id: "cos",
                display_name: "Tencent COS (S3)",
                default_region: "ap-guangzhou",
                default_force_path_style: false,
                needs_account_id: false,
                supports_aliyun_extensions: false,
                regions: COS_REGIONS,
            },
            Self::QiniuKodo => ProviderPreset {
                kind: self,
                id: "kodo",
                display_name: "Qiniu Kodo (S3)",
                default_region: "cn-east-1",
                default_force_path_style: false,
                needs_account_id: false,
                supports_aliyun_extensions: false,
                regions: KODO_REGIONS,
            },
            Self::CustomS3 => ProviderPreset {
                kind: self,
                id: "custom_s3",
                display_name: "MinIO / RustFS / Custom S3",
                default_region: "us-east-1",
                default_force_path_style: true,
                needs_account_id: false,
                supports_aliyun_extensions: false,
                regions: CUSTOM_REGIONS,
            },
        }
    }
}

/// Built-in provider metadata preset exported to UI & config dialogs.
#[derive(Debug, Clone, Serialize)]
pub struct ProviderPreset {
    /// Provider variant.
    pub kind: ProviderKind,
    /// Stable wire ID.
    pub id: &'static str,
    /// Human-readable display name.
    pub display_name: &'static str,
    /// Default region value.
    pub default_region: &'static str,
    /// Recommended path-style setting.
    pub default_force_path_style: bool,
    /// Whether Cloudflare Account ID is helpful for generating default endpoints.
    pub needs_account_id: bool,
    /// Whether native Aliyun OSS extensions (Stat, Info, Cname, CORS, Restore, CRC64) exist.
    pub supports_aliyun_extensions: bool,
    /// Region catalog.
    pub regions: &'static [RegionPreset],
}

/// Region preset entry.
#[derive(Debug, Clone, Serialize)]
pub struct RegionPreset {
    /// Provider region code.
    pub id: &'static str,
    /// Descriptive label.
    pub label: &'static str,
}

impl RegionPreset {
    const fn new(id: &'static str, label: &'static str) -> Self {
        Self { id, label }
    }
}

/// Authorized bucket rule for a least-privilege RAM / STS account whose `ListBuckets` is denied.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScopedBucket {
    /// Target bucket name.
    pub bucket: String,
    /// Optional bucket region or endpoint hint (e.g. `oss-cn-hongkong` or `oss-cn-hangzhou`).
    #[serde(default)]
    pub region: Option<String>,
    /// Optional authorized prefix root inside this bucket (e.g. `dev/` or `team-a/assets/`).
    #[serde(default)]
    pub prefix: Option<String>,
}

/// Persisted cloud storage account configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountProfile {
    /// Unique identifier (`uuid`).
    pub uuid: String,
    /// Cloud provider backend type.
    pub provider: ProviderKind,
    /// Display name shown in sidebar and switcher.
    pub name: String,
    /// Optional remark (environment tag such as `Prod`, `Staging`).
    #[serde(default)]
    pub remark: Option<String>,
    /// AccessKey ID.
    pub access_key: String,
    /// Secret AccessKey.
    pub secret_key: String,
    /// Optional STS security token.
    #[serde(default)]
    pub session_token: Option<String>,
    /// Explicit endpoint URL (overrides region preset if non-empty).
    #[serde(default)]
    pub endpoint: Option<String>,
    /// Region code (for example `oss-cn-hangzhou`, `auto`, `cn-beijing`, `us-east-1`).
    #[serde(default)]
    pub region: Option<String>,
    /// Cloudflare Account ID when using Cloudflare R2.
    #[serde(default)]
    pub account_id: Option<String>,
    /// Force path-style addressing (`https://endpoint/bucket/key`).
    #[serde(default)]
    pub force_path_style: bool,
    /// Optional HTTP/HTTPS/SOCKS5 proxy URL overriding global proxy setting.
    #[serde(default)]
    pub proxy_url: Option<String>,
    /// Optional default custom domain when bucket-specific override is absent.
    #[serde(default)]
    pub default_custom_domain: Option<String>,
    /// Optional preferred default bucket to select on connect.
    #[serde(default)]
    pub default_bucket: Option<String>,
    /// Explicitly scoped buckets & optional prefixes for low-privilege RAM / STS accounts.
    #[serde(default)]
    pub scoped_buckets: Vec<ScopedBucket>,
    /// Read-only safeguard hiding/blocking mutating operations in UI & queue.
    #[serde(default)]
    pub read_only: bool,
    /// Aliyun RAM Role ARN to assume dynamically via STS (`acs:ram::...`).
    #[serde(default)]
    pub ram_role_arn: Option<String>,
    /// Optional STS role session name when assuming `ram_role_arn`.
    #[serde(default)]
    pub ram_session_name: Option<String>,
    /// Optional cross-account ExternalId passed to STS `AssumeRole`.
    #[serde(default)]
    pub ram_external_id: Option<String>,
    /// Optional STS region (`cn-hangzhou`, etc.) overriding `region` when calling STS.
    #[serde(default)]
    pub sts_region: Option<String>,
    /// Optional expiration ISO8601 hint for static STS tokens.
    #[serde(default)]
    pub sts_expiration: Option<String>,
    /// Optional Cloudflare API Token (`Bearer`) for R2 REST API, custom domains, and usage telemetry.
    #[serde(default)]
    pub cf_api_token: Option<String>,
    /// Optional local Cloudflare `cf` CLI OAuth profile name (for example `demo-cf-profile`).
    #[serde(default)]
    pub cf_profile: Option<String>,
    /// Optional Cloudflare R2 data residency jurisdiction (`"default"`, `"eu"`, `"fedramp"`).
    #[serde(default)]
    pub r2_jurisdiction: Option<String>,
}

impl Default for AccountProfile {
    fn default() -> Self {
        Self {
            uuid: String::new(),
            provider: ProviderKind::AliyunOss,
            name: String::new(),
            remark: None,
            access_key: String::new(),
            secret_key: String::new(),
            session_token: None,
            endpoint: None,
            region: None,
            account_id: None,
            force_path_style: false,
            proxy_url: None,
            default_custom_domain: None,
            default_bucket: None,
            scoped_buckets: Vec::new(),
            read_only: false,
            ram_role_arn: None,
            ram_session_name: None,
            ram_external_id: None,
            sts_region: None,
            sts_expiration: None,
            cf_api_token: None,
            cf_profile: None,
            r2_jurisdiction: None,
        }
    }
}

impl AccountProfile {
    /// Resolves the canonical region identifier used by requests and presets.
    pub fn resolved_region(&self) -> String {
        if let Some(region) = self
            .region
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return region.to_string();
        }
        self.provider.preset().default_region.to_string()
    }

    /// Resolves the Aliyun OSS V4 signing region (for example `"cn-hangzhou"` from `"oss-cn-hangzhou"`).
    pub fn aliyun_signing_region(&self) -> String {
        let region = self.resolved_region();
        if let Some(stripped) = region.strip_prefix("oss-") {
            stripped.to_string()
        } else {
            region
        }
    }

    /// Returns explicit scoped bucket rules, falling back to `default_bucket` if present.
    pub fn effective_scoped_buckets(&self) -> Vec<ScopedBucket> {
        let mut out: Vec<ScopedBucket> = self
            .scoped_buckets
            .iter()
            .filter(|b| !b.bucket.trim().is_empty())
            .cloned()
            .collect();
        if out.is_empty()
            && let Some(bucket) = self
                .default_bucket
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        {
            out.push(ScopedBucket {
                bucket: bucket.to_string(),
                region: self.region.clone(),
                prefix: None,
            });
        }
        out
    }

    /// Clones this profile routed to a bucket-specific region or endpoint host
    /// (for example `"oss-cn-hongkong"`, `"cn-hongkong"`, or `"oss-cn-hongkong.aliyuncs.com"`).
    pub fn with_bucket_region(&self, region_or_endpoint: &str) -> Self {
        let raw = region_or_endpoint.trim();
        let mut cloned = self.clone();
        if raw.is_empty() {
            return cloned;
        }
        let host = raw
            .strip_prefix("https://")
            .or_else(|| raw.strip_prefix("http://"))
            .unwrap_or(raw)
            .trim_end_matches('/');

        if self.provider == ProviderKind::AliyunOss {
            let token = host.split('.').next().unwrap_or(host);
            let normalized = if token.starts_with("oss-") {
                token.to_string()
            } else {
                format!("oss-{token}")
            };
            cloned.region = Some(normalized);
            cloned.endpoint = None;
        } else if host.contains('.') {
            cloned.endpoint = Some(format!("https://{host}"));
        } else {
            cloned.region = Some(host.to_string());
        }
        cloned
    }

    /// Extracts the 32-char Cloudflare R2 Account ID from `account_id` or an explicit R2 endpoint URL.
    pub fn resolved_r2_account_id(&self) -> Option<String> {
        if let Some(id) = self
            .account_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some(id.to_string());
        }
        let ep = self.endpoint.as_deref()?.trim();
        let host = ep
            .strip_prefix("https://")
            .or_else(|| ep.strip_prefix("http://"))
            .unwrap_or(ep);
        let first = host.split('.').next()?.trim();
        if first.len() == 32 && first.chars().all(|c| c.is_ascii_hexdigit()) {
            Some(first.to_string())
        } else {
            None
        }
    }

    /// Resolves the base service endpoint URL from explicit `endpoint` or provider + region defaults.
    pub fn resolved_endpoint(&self) -> SdkResult<Url> {
        if let Some(raw) = self
            .endpoint
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let with_scheme = if raw.contains("://") {
                raw.to_string()
            } else {
                format!("https://{raw}")
            };
            return Ok(Url::parse(&with_scheme)?);
        }

        let region = self.resolved_region();
        let url_str = match self.provider {
            ProviderKind::AliyunOss => {
                let host_region = if region.starts_with("oss-") {
                    region
                } else {
                    format!("oss-{region}")
                };
                format!("https://{host_region}.aliyuncs.com")
            }
            ProviderKind::CloudflareR2 => {
                let account_id = self
                    .account_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        SdkError::InvalidConfig(
                            "Cloudflare R2 requires either Account ID or explicit Endpoint URL"
                                .to_string(),
                        )
                    })?;
                match self
                    .r2_jurisdiction
                    .as_deref()
                    .map(|s| s.trim().to_ascii_lowercase())
                    .as_deref()
                {
                    Some("eu") => format!("https://{account_id}.eu.r2.cloudflarestorage.com"),
                    Some("fedramp") => {
                        format!("https://{account_id}.fedramp.r2.cloudflarestorage.com")
                    }
                    _ => format!("https://{account_id}.r2.cloudflarestorage.com"),
                }
            }
            ProviderKind::VolcengineTos => {
                format!("https://tos-s3-{region}.volces.com")
            }
            ProviderKind::AwsS3 => {
                if region == "us-east-1" {
                    "https://s3.us-east-1.amazonaws.com".to_string()
                } else {
                    format!("https://s3.{region}.amazonaws.com")
                }
            }
            ProviderKind::TencentCos => {
                format!("https://cos.{region}.myqcloud.com")
            }
            ProviderKind::QiniuKodo => {
                format!("https://s3.{region}.qiniucs.com")
            }
            ProviderKind::CustomS3 => {
                return Err(SdkError::InvalidConfig(
                    "Custom S3 account requires an explicit Endpoint URL".to_string(),
                ));
            }
        };

        Ok(Url::parse(&url_str)?)
    }
}

/// Summary row returned by `list_buckets`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BucketSummary {
    /// Bucket name.
    pub name: String,
    /// Location / datacenter code (for example `oss-cn-hangzhou`).
    #[serde(default)]
    pub location: Option<String>,
    /// Region code derived from location or profile.
    #[serde(default)]
    pub region: Option<String>,
    /// ISO8601 creation timestamp.
    #[serde(default)]
    pub creation_date: Option<String>,
    /// Extranet endpoint if reported by provider.
    #[serde(default)]
    pub extranet_endpoint: Option<String>,
    /// Intranet endpoint if reported by provider.
    #[serde(default)]
    pub intranet_endpoint: Option<String>,
    /// Default storage class (if reported).
    #[serde(default)]
    pub storage_class: Option<String>,
}

/// Bucket access control preset.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum BucketAcl {
    /// Owner read/write only.
    #[default]
    Private,
    /// Public read, owner write.
    PublicRead,
    /// Public read/write.
    PublicReadWrite,
    /// Server default.
    Default,
    /// Provider-specific ACL string.
    Other(String),
}

impl BucketAcl {
    /// Serializes ACL into the standard `x-amz-acl` / `x-oss-acl` header string.
    pub fn as_header_value(&self) -> &str {
        match self {
            Self::Private => "private",
            Self::PublicRead => "public-read",
            Self::PublicReadWrite => "public-read-write",
            Self::Default => "default",
            Self::Other(s) => s.as_str(),
        }
    }

    /// Parses XML `<Grant>` or header value into `BucketAcl`.
    pub fn from_wire(raw: &str) -> Self {
        match raw.trim() {
            "private" => Self::Private,
            "public-read" => Self::PublicRead,
            "public-read-write" => Self::PublicReadWrite,
            "default" => Self::Default,
            other => Self::Other(other.to_string()),
        }
    }
}

/// Detailed bucket configuration and telemetry.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BucketInfo {
    /// Bucket name.
    pub name: String,
    /// Datacenter location.
    #[serde(default)]
    pub location: Option<String>,
    /// Creation timestamp.
    #[serde(default)]
    pub creation_date: Option<String>,
    /// Access control grant.
    #[serde(default)]
    pub acl: Option<BucketAcl>,
    /// Storage class (`Standard`, `IA`, `Archive`, `ColdArchive`, etc.).
    #[serde(default)]
    pub storage_class: Option<String>,
    /// Data redundancy type (`LRS` or `ZRS`).
    #[serde(default)]
    pub data_redundancy_type: Option<String>,
    /// Whether transfer acceleration is enabled.
    #[serde(default)]
    pub transfer_acceleration: Option<bool>,
    /// Extranet endpoint host.
    #[serde(default)]
    pub extranet_endpoint: Option<String>,
    /// Intranet endpoint host.
    #[serde(default)]
    pub intranet_endpoint: Option<String>,
    /// Versioning state (`Enabled` / `Suspended`), if reported.
    #[serde(default)]
    pub versioning: Option<String>,
    /// Whether Block Public Access is enabled on the bucket.
    #[serde(default)]
    pub block_public_access: Option<bool>,
}

/// Bucket storage usage telemetry (`GetBucketStat`).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BucketStat {
    /// Total consumed storage bytes.
    pub storage_bytes: u64,
    /// Total object count in the bucket.
    pub object_count: u64,
    /// Active multipart upload count, if reported.
    #[serde(default)]
    pub multipart_upload_count: Option<u64>,
    /// Archive / cold-archive breakdown if reported.
    #[serde(default)]
    pub archive_storage_bytes: Option<u64>,
    /// Standard storage bytes (`StandardStorage`), if reported.
    #[serde(default)]
    pub standard_storage_bytes: Option<u64>,
    /// Standard object count (`StandardObjectCount`), if reported.
    #[serde(default)]
    pub standard_object_count: Option<u64>,
    /// Infrequent Access storage bytes (`InfrequentAccessStorage`), if reported.
    #[serde(default)]
    pub ia_storage_bytes: Option<u64>,
    /// Infrequent Access object count (`InfrequentAccessObjectCount`), if reported.
    #[serde(default)]
    pub ia_object_count: Option<u64>,
    /// Archive object count (`ArchiveObjectCount`), if reported.
    #[serde(default)]
    pub archive_object_count: Option<u64>,
    /// Cold Archive storage bytes (`ColdArchiveStorage`), if reported.
    #[serde(default)]
    pub cold_archive_storage_bytes: Option<u64>,
    /// Cold Archive object count (`ColdArchiveObjectCount`), if reported.
    #[serde(default)]
    pub cold_archive_object_count: Option<u64>,
    /// Deep Cold Archive storage bytes (`DeepColdArchiveStorage`), if reported.
    #[serde(default)]
    pub deep_cold_archive_storage_bytes: Option<u64>,
    /// Deep Cold Archive object count (`DeepColdArchiveObjectCount`), if reported.
    #[serde(default)]
    pub deep_cold_archive_object_count: Option<u64>,
}

/// Bucket hotlink protection (Referer) configuration.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct BucketReferer {
    pub allow_empty_referer: bool,
    #[serde(default)]
    pub allow_truncate_query_string: Option<bool>,
    #[serde(default)]
    pub referer_list: Vec<String>,
    #[serde(default)]
    pub referer_blacklist: Vec<String>,
}

/// Bucket default server-side encryption configuration.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct BucketEncryption {
    pub sse_algorithm: String,
    #[serde(default)]
    pub kms_master_key_id: Option<String>,
    #[serde(default)]
    pub kms_data_encryption: Option<String>,
}

/// Lifecycle storage-class transition rule entry.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LifecycleTransition {
    #[serde(default)]
    pub days: Option<u32>,
    #[serde(default)]
    pub date: Option<String>,
    pub storage_class: String,
}

/// Bucket lifecycle management rule summary.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LifecycleRule {
    #[serde(default)]
    pub id: Option<String>,
    pub prefix: String,
    pub status: String,
    #[serde(default)]
    pub expiration_days: Option<u32>,
    #[serde(default)]
    pub expiration_date: Option<String>,
    #[serde(default)]
    pub transitions: Vec<LifecycleTransition>,
}

/// Bucket key/value governance tag.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct BucketTag {
    pub key: String,
    pub value: String,
}

/// Bucket MetaQuery (data indexing) status.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct MetaQueryStatus {
    pub state: String,
    #[serde(default)]
    pub phase: Option<String>,
    #[serde(default)]
    pub create_time: Option<String>,
    #[serde(default)]
    pub update_time: Option<String>,
}

/// Object count and storage size aggregated by storage class under a prefix.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StorageClassStat {
    pub storage_class: String,
    pub object_count: u64,
    pub total_bytes: u64,
}

/// On-demand recursive statistics for a directory or bucket prefix.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DirectoryStats {
    pub prefix: String,
    pub object_count: u64,
    pub total_bytes: u64,
    pub subdir_count: u64,
    pub truncated: bool,
    #[serde(default)]
    pub by_storage_class: Vec<StorageClassStat>,
    #[serde(default)]
    pub source: Option<String>,
}

/// Custom CNAME binding reported by Aliyun OSS `ListCname`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CnameInfo {
    /// Bound domain hostname.
    pub domain: String,
    /// Binding verification status (`Enabled`, `Disabled`, etc.).
    #[serde(default)]
    pub status: String,
    /// Last modification timestamp.
    #[serde(default)]
    pub last_modified: Option<String>,
    /// Certificate status (`Enabled`, `Disabled`, etc.).
    #[serde(default)]
    pub certificate_status: Option<String>,
}

/// CORS configuration rule on a bucket.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct CorsRule {
    /// Optional rule ID.
    #[serde(default)]
    pub id: Option<String>,
    /// Allowed origins (for example `["*"]` or `["https://app.example.com"]`).
    #[serde(default)]
    pub allowed_origins: Vec<String>,
    /// Allowed HTTP methods (`GET`, `PUT`, `POST`, `DELETE`, `HEAD`).
    #[serde(default)]
    pub allowed_methods: Vec<String>,
    /// Allowed request headers (`["*"]`).
    #[serde(default)]
    pub allowed_headers: Vec<String>,
    /// Exposed response headers (`ETag`, `x-oss-request-id`, etc.).
    #[serde(default)]
    pub expose_headers: Vec<String>,
    /// Preflight cache lifetime in seconds.
    #[serde(default)]
    pub max_age_seconds: Option<u32>,
}

/// Bucket creation request payload.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CreateBucketRequest {
    /// Globally unique bucket name.
    pub name: String,
    /// Region override if different from account default.
    #[serde(default)]
    pub region: Option<String>,
    /// Initial ACL.
    #[serde(default)]
    pub acl: Option<BucketAcl>,
    /// Initial storage class (`Standard`, `IA`, `Archive`, etc.).
    #[serde(default)]
    pub storage_class: Option<String>,
    /// Redundancy (`LRS` or `ZRS`).
    #[serde(default)]
    pub redundancy: Option<String>,
}

/// File or virtual folder entry returned from object listings.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ObjectItem {
    /// Full object key (`foo/bar.png` or `foo/` for directories).
    pub key: String,
    /// Display basename relative to current listing prefix.
    pub name: String,
    /// Whether this item represents a virtual directory prefix.
    pub is_dir: bool,
    /// Byte length (`0` for directories).
    pub size: u64,
    /// Server-reported ISO8601 / RFC3339 modification timestamp.
    #[serde(default)]
    pub last_modified: Option<String>,
    /// Parsed epoch milliseconds for fast client-side sorting and date filtering.
    #[serde(default)]
    pub last_modified_ms: Option<i64>,
    /// Quoted or stripped entity tag.
    #[serde(default)]
    pub etag: Option<String>,
    /// Storage class (`Standard`, `IA`, `Archive`, etc.).
    #[serde(default)]
    pub storage_class: Option<String>,
    /// Archive restore status header / state if applicable.
    #[serde(default)]
    pub restore_status: Option<String>,
}

/// Detailed object HEAD metadata.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ObjectHead {
    /// Full object key.
    pub key: String,
    /// Exact byte size.
    pub content_length: u64,
    /// MIME content type.
    #[serde(default)]
    pub content_type: Option<String>,
    /// ETag digest string.
    #[serde(default)]
    pub etag: Option<String>,
    /// Last-Modified timestamp string.
    #[serde(default)]
    pub last_modified: Option<String>,
    /// Storage class (`Standard`, `Archive`, etc.).
    #[serde(default)]
    pub storage_class: Option<String>,
    /// Aliyun OSS CRC64 ECMA-182 decimal digest, if returned.
    #[serde(default)]
    pub crc64: Option<String>,
    /// Archive restore progress (`ongoing-request="true"`, etc.).
    #[serde(default)]
    pub restore_status: Option<String>,
    /// Object-level access control (`default`, `private`, `public-read`, `public-read-write`), if fetched.
    #[serde(default)]
    pub acl: Option<BucketAcl>,
    /// Custom metadata headers (`x-oss-meta-*` / `x-amz-meta-*`).
    #[serde(default)]
    pub metadata: BTreeMap<String, String>,
}

/// Parameters for `list_objects_page`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ListObjectsParams {
    /// Bucket name.
    pub bucket: String,
    /// Prefix filter (must end with `/` when browsing inside a folder).
    #[serde(default)]
    pub prefix: String,
    /// Grouping delimiter (`Some("/")` for folder view, `None` for recursive index).
    #[serde(default)]
    pub delimiter: Option<String>,
    /// Pagination token (`ContinuationToken` for S3 V2 or `marker` for OSS V1/V2).
    #[serde(default)]
    pub continuation_token: Option<String>,
    /// Maximum keys per page (`1..=1000`).
    #[serde(default = "default_max_keys")]
    pub max_keys: u32,
}

fn default_max_keys() -> u32 {
    200
}

/// Single page of listed objects and virtual subdirectories.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ListObjectsPage {
    /// Bucket queried.
    pub bucket: String,
    /// Prefix queried.
    pub prefix: String,
    /// Objects and virtual directories combined (`directories` + `files`).
    pub items: Vec<ObjectItem>,
    /// True if more pages exist on the server.
    pub is_truncated: bool,
    /// Opaque continuation token to request the next page.
    #[serde(default)]
    pub next_continuation_token: Option<String>,
}

/// Active multipart upload entry from `ListMultipartUploads`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MultipartUploadItem {
    /// Target object key.
    pub key: String,
    /// Multipart upload ID.
    pub upload_id: String,
    /// Timestamp when upload was initiated.
    #[serde(default)]
    pub initiated: Option<String>,
    /// Storage class, if returned.
    #[serde(default)]
    pub storage_class: Option<String>,
}

/// Parameters for generating presigned or public object URLs.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PresignOptions {
    /// Bucket name.
    pub bucket: String,
    /// Object key.
    pub key: String,
    /// HTTP method (`"GET"` or `"PUT"`).
    #[serde(default = "default_get_method")]
    pub method: String,
    /// Expiration duration in seconds (`60..=604800`).
    #[serde(default = "default_expires")]
    pub expires_secs: u64,
    /// Optional custom CNAME or CDN domain hostname (e.g., `cdn.example.com` or `https://cdn.example.com`).
    #[serde(default)]
    pub custom_domain: Option<String>,
    /// Optional image processing query/style suffix (for example `x-oss-process=style/thumb` or `?imageView2/2/w/800`).
    #[serde(default)]
    pub image_style: Option<String>,
    /// Optional `response-content-disposition` query override (`attachment; filename="..."`).
    #[serde(default)]
    pub response_content_disposition: Option<String>,
}

fn default_get_method() -> String {
    "GET".to_string()
}

fn default_expires() -> u64 {
    3600
}

/// Feature matrix reported by the active storage driver.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DriverCapabilities {
    /// Supports `get_bucket_stat`.
    pub supports_bucket_stat: bool,
    /// Supports `get_bucket_info`.
    pub supports_bucket_info: bool,
    /// Supports `list_cnames`.
    pub supports_cname: bool,
    /// Supports `get_bucket_cors` / `put_bucket_cors`.
    pub supports_cors: bool,
    /// Supports `list_multipart_uploads` / `abort_multipart_upload`.
    pub supports_multipart_cleanup: bool,
    /// Supports `restore_object` (Archive/ColdArchive unfreeze).
    pub supports_restore_archive: bool,
    /// Computes/verifies `CRC64-ECMA` checksums on upload.
    pub supports_crc64: bool,
}

/// Account connectivity diagnostic report.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ConnectionReport {
    /// Whether credentials and endpoint succeeded.
    pub ok: bool,
    /// Resolved endpoint URL string.
    pub endpoint: String,
    /// Number of buckets visible (or status confirmation if single-bucket token).
    pub bucket_count: usize,
    /// Latency in milliseconds.
    pub latency_ms: u64,
    /// Supported driver capabilities.
    pub capabilities: DriverCapabilities,
    /// Optional diagnostic message.
    #[serde(default)]
    pub message: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_profile(provider: ProviderKind) -> AccountProfile {
        AccountProfile {
            uuid: "u-1".into(),
            provider,
            name: "Test".into(),
            access_key: "ak".into(),
            secret_key: "sk".into(),
            account_id: Some("acct123".into()),
            force_path_style: provider.preset().default_force_path_style,
            ..Default::default()
        }
    }

    #[test]
    fn resolves_default_endpoints_for_all_builtin_providers() {
        assert_eq!(
            base_profile(ProviderKind::AliyunOss)
                .resolved_endpoint()
                .unwrap()
                .as_str(),
            "https://oss-cn-hangzhou.aliyuncs.com/"
        );
        assert_eq!(
            base_profile(ProviderKind::AliyunOss).aliyun_signing_region(),
            "cn-hangzhou"
        );
        assert_eq!(
            base_profile(ProviderKind::CloudflareR2)
                .resolved_endpoint()
                .unwrap()
                .as_str(),
            "https://acct123.r2.cloudflarestorage.com/"
        );
        assert_eq!(
            base_profile(ProviderKind::VolcengineTos)
                .resolved_endpoint()
                .unwrap()
                .as_str(),
            "https://tos-s3-cn-beijing.volces.com/"
        );
        assert_eq!(
            base_profile(ProviderKind::TencentCos)
                .resolved_endpoint()
                .unwrap()
                .as_str(),
            "https://cos.ap-guangzhou.myqcloud.com/"
        );
        assert_eq!(
            base_profile(ProviderKind::QiniuKodo)
                .resolved_endpoint()
                .unwrap()
                .as_str(),
            "https://s3.cn-east-1.qiniucs.com/"
        );
    }

    #[test]
    fn custom_s3_requires_explicit_endpoint() {
        let p = base_profile(ProviderKind::CustomS3);
        assert!(matches!(
            p.resolved_endpoint(),
            Err(SdkError::InvalidConfig(_))
        ));
    }
}
