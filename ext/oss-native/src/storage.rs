use std::collections::BTreeMap;
use std::path::PathBuf;

use oss_sdk::model::{AccountProfile, ProviderKind};
use oss_sdk::transfer::MultipartCheckpoint;
use serde::{Deserialize, Serialize};

/// Application preferences saved locally in `state.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettingsDisk {
    /// UI appearance preference: `"system" | "light" | "dark"`.
    pub theme: String,
    /// Preferred locale: `"zh-CN" | "en"`.
    pub locale: String,
    /// Object listing page size (`50..=1000`).
    pub paging: u32,
    /// Active browser view layout: `"table" | "grid"`.
    pub show_type: String,
    /// Hide delete controls in object browser to guard production buckets.
    pub hidden_del_btn: bool,
    /// Skip secondary confirmation dialog before deleting objects.
    pub delete_no_ask: bool,
    /// Skip upload confirmation modal when dropping or picking files.
    pub upload_no_ask: bool,
    /// Overwrite remote objects when key already exists.
    pub is_overwrite: bool,
    /// Copy uploaded object link / Markdown automatically when single/small upload completes.
    pub auto_copy_after_upload: bool,
    /// Link copy mode: `"url" | "markdown"`.
    pub copy_type: String,
    /// Clipboard image filename generation rule: `"timestamp" | "uuid" | "datetime_rand"`.
    pub paste_naming: String,
    /// Default presigned URL TTL in seconds.
    pub expires_secs: u64,
    /// Default destination folder for downloads.
    pub download_dir: String,
    /// Optional global proxy URL (`""`, `"system"`, `"direct"`, `"http://..."`, `"socks5://..."`).
    pub global_proxy: String,
    /// Target account UUID for tray quick-uploads.
    pub tray_account_id: Option<String>,
    /// Target bucket name for tray quick-uploads.
    pub tray_bucket: Option<String>,
    /// Target key prefix for tray quick-uploads.
    pub tray_prefix: Option<String>,
    /// Launch automatically at user login.
    pub launch_at_login: bool,
    /// Right inspector visibility preference.
    pub inspector_open: bool,
    /// Bottom transfer queue drawer visibility preference.
    pub queue_open: bool,
    /// Automatically batch-load object ACLs when listing a directory (disable to match Aliyun Console lazy ACL mode).
    #[serde(default = "default_true")]
    pub auto_fetch_object_acl: bool,
}

impl Default for AppSettingsDisk {
    fn default() -> Self {
        Self {
            theme: "system".to_string(),
            locale: "zh-CN".to_string(),
            paging: 200,
            show_type: "table".to_string(),
            hidden_del_btn: false,
            delete_no_ask: false,
            upload_no_ask: false,
            is_overwrite: true,
            auto_copy_after_upload: false,
            copy_type: "url".to_string(),
            paste_naming: "datetime_rand".to_string(),
            expires_secs: 3600,
            download_dir: default_downloads_dir().to_string_lossy().into_owned(),
            global_proxy: String::new(),
            tray_account_id: None,
            tray_bucket: None,
            tray_prefix: None,
            launch_at_login: false,
            inspector_open: true,
            queue_open: false,
            auto_fetch_object_acl: true,
        }
    }
}

/// Per-bucket remembered domain, image processing suffix, and last visited directory.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct BucketPref {
    /// Custom CDN / bound domain hostname for URL sharing & previews.
    pub custom_domain: Option<String>,
    /// Image style query/suffix (for example `?x-oss-process=style/thumb` or `-preview`).
    pub image_style: Option<String>,
    /// Last opened prefix within this bucket.
    pub last_prefix: Option<String>,
}

/// Complete persisted desktop state stored in `data_dir()/state.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct PersistedAppState {
    /// Configured cloud storage accounts.
    pub accounts: Vec<AccountProfile>,
    /// Active account UUID selected at startup.
    pub active_account_id: Option<String>,
    /// Per-bucket preferences keyed by `"{account_uuid}::{bucket}"`.
    pub bucket_prefs: BTreeMap<String, BucketPref>,
    /// Global user settings.
    pub settings: AppSettingsDisk,
}

/// Persisted transfer queue record kept on disk for pause/resume & history.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferTaskRecord {
    /// Unique task UUID.
    pub id: String,
    /// Transfer operation type: `"upload" | "download" | "fetch"`.
    pub kind: String,
    /// Current lifecycle state: `"queued" | "running" | "paused" | "completed" | "failed" | "cancelled"`.
    pub status: String,
    /// Account UUID owning the task.
    pub account_id: String,
    /// Bucket name.
    pub bucket: String,
    /// Remote object key.
    pub key: String,
    /// Display filename.
    pub file_name: String,
    /// Local path (source for uploads, destination for downloads).
    #[serde(default)]
    pub local_path: Option<String>,
    /// Source HTTP(S) URL for remote fetch tasks.
    #[serde(default)]
    pub source_url: Option<String>,
    /// Overwrite behavior flag.
    #[serde(default = "default_true")]
    pub overwrite: bool,
    /// Bytes transferred so far.
    pub transferred_bytes: u64,
    /// Expected total bytes (`0` when unknown).
    pub total_bytes: u64,
    /// Instantaneous speed in bytes per second.
    pub speed_bps: u64,
    /// Failure message if `status == "failed"`.
    #[serde(default)]
    pub error: Option<String>,
    /// Resumable multipart checkpoint (`UploadId` + uploaded part ETags).
    #[serde(default)]
    pub checkpoint: Option<MultipartCheckpoint>,
    /// Creation timestamp (epoch ms).
    pub created_at_ms: i64,
    /// Last update timestamp (epoch ms).
    pub updated_at_ms: i64,
}

fn default_true() -> bool {
    true
}

/// Resolves the persistent application data directory (`~/Library/Application Support/com.solarhell.oss-client` on macOS).
/// Must never touch `nsh_core::prelude::data_dir()`, which panics outside an entered NSH reactive graph
/// (e.g. inside `LazyLock` initialization or background Tokio workers).
pub fn app_data_dir() -> PathBuf {
    if let Some(base) = dirs::data_dir() {
        return base.join("com.solarhell.oss-client");
    }
    std::env::temp_dir().join("oss-client-data")
}

/// Resolves the application cache directory (`~/Library/Caches/com.solarhell.oss-client` on macOS).
pub fn app_cache_dir() -> PathBuf {
    if let Some(base) = dirs::cache_dir() {
        return base.join("com.solarhell.oss-client");
    }
    app_data_dir().join("cache")
}

/// Resolves the user's Downloads directory cleanly.
pub fn default_downloads_dir() -> PathBuf {
    if let Some(d) = dirs::download_dir() {
        return d;
    }
    if let Some(h) = dirs::home_dir() {
        return h.join("Downloads");
    }
    std::env::temp_dir()
}

pub fn load_persisted_state() -> PersistedAppState {
    let path = app_data_dir().join("state.json");
    match std::fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => PersistedAppState::default(),
    }
}

pub fn save_persisted_state(state: &PersistedAppState) -> Result<(), String> {
    let dir = app_data_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    write_atomic_secure(&dir.join("state.json"), json.as_bytes())
}

pub fn load_persisted_transfers() -> Vec<TransferTaskRecord> {
    let path = app_data_dir().join("transfers.json");
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    let mut list: Vec<TransferTaskRecord> = serde_json::from_str(&raw).unwrap_or_default();
    // Any task left in `running` or `queued` across a crash/restart pauses cleanly
    // so users can resume from its persisted checkpoint without surprise background traffic.
    for item in &mut list {
        if item.status == "running" || item.status == "queued" {
            item.status = "paused".to_string();
            item.speed_bps = 0;
        }
    }
    list
}

pub fn save_persisted_transfers(tasks: &[TransferTaskRecord]) -> Result<(), String> {
    let dir = app_data_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(tasks).map_err(|e| e.to_string())?;
    write_atomic_secure(&dir.join("transfers.json"), json.as_bytes())
}

fn write_atomic_secure(target: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    let tmp = target.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, target).map_err(|e| e.to_string())
}

/// Public, secret-free summary of a locally configured Aliyun / Cloudflare CLI profile.
#[derive(Debug, Clone, Serialize)]
pub struct CliProfileSummary {
    /// Stable identifier (`"aliyun:<name>"`, `"ossutil:default"`, `"cf:<name>"`, or `"cf-env:default"`).
    pub id: String,
    /// Target storage provider (`"aliyun"` or `"r2"`).
    pub provider: String,
    /// Origin tool (`"aliyun-cli"`, `"ossutil"`, `"cf-cli"`, or `"cf-env"`).
    pub source: String,
    /// Display name.
    pub name: String,
    /// Credential mode (`"AK"`, `"StsToken"`, `"RamRoleArn"`, `"OAuth Profile"`, `"API Token"`).
    pub mode: String,
    /// Normalized region code (`"oss-cn-hangzhou"`, `"auto"`).
    pub region: String,
    /// Masked AccessKey / Token preview (never reveals full key or secret).
    pub ak_preview: String,
    /// RAM Role ARN if mode uses `AssumeRole`.
    pub ram_role_arn: Option<String>,
    /// Cloudflare Account ID if known from `cf` config.
    pub account_id: Option<String>,
    /// Whether this profile is currently active.
    pub is_current: bool,
}

/// Summary returned after importing local Aliyun CLI / ossutil profiles.
#[derive(Debug, Clone, Serialize)]
pub struct CliImportReport {
    /// Number of accounts inserted or updated.
    pub imported_count: usize,
    /// Names of accounts imported.
    pub names: Vec<String>,
}

#[derive(Debug, Clone)]
pub(crate) struct ParsedCliRecord {
    summary: CliProfileSummary,
    profile: AccountProfile,
}

#[derive(Debug, Deserialize, Default)]
struct AliyunCliConfig {
    #[serde(default)]
    current: Option<String>,
    #[serde(default)]
    profiles: Vec<AliyunCliProfileRaw>,
}

#[derive(Debug, Deserialize, Default)]
struct AliyunCliProfileRaw {
    #[serde(default)]
    name: String,
    #[serde(default)]
    mode: String,
    #[serde(default)]
    access_key_id: Option<String>,
    #[serde(default)]
    access_key_secret: Option<String>,
    #[serde(default)]
    sts_token: Option<String>,
    #[serde(default)]
    region_id: Option<String>,
    #[serde(default)]
    ram_role_arn: Option<String>,
    #[serde(default)]
    ram_session_name: Option<String>,
    #[serde(default)]
    source_profile: Option<String>,
    #[serde(default)]
    sts_region: Option<String>,
}

fn mask_ak(ak: &str) -> String {
    let trimmed = ak.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() >= 12 {
        let head: String = chars[..6].iter().collect();
        let tail: String = chars[chars.len() - 4..].iter().collect();
        format!("{head}••••{tail}")
    } else if chars.len() > 4 {
        let head: String = chars[..4].iter().collect();
        format!("{head}••••")
    } else if chars.is_empty() {
        "(STS / RAM)".to_string()
    } else {
        "••••".to_string()
    }
}

fn normalize_aliyun_oss_region(raw: Option<&str>) -> String {
    let clean = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("cn-hangzhou");
    let first = clean.split('.').next().unwrap_or(clean);
    if first.starts_with("oss-") {
        first.to_string()
    } else {
        format!("oss-{first}")
    }
}

fn parse_aliyun_cli_records(raw: &str) -> Vec<ParsedCliRecord> {
    let Ok(cfg) = serde_json::from_str::<AliyunCliConfig>(raw) else {
        return Vec::new();
    };
    let current = cfg.current.as_deref().unwrap_or("");
    let mut by_name: BTreeMap<String, &AliyunCliProfileRaw> = BTreeMap::new();
    for p in &cfg.profiles {
        by_name.insert(p.name.clone(), p);
    }

    let mut out = Vec::new();
    for p in &cfg.profiles {
        if p.name.trim().is_empty() {
            continue;
        }
        let mode = if p.mode.trim().is_empty() {
            "AK".to_string()
        } else {
            p.mode.trim().to_string()
        };
        if !matches!(
            mode.as_str(),
            "AK" | "StsToken" | "RamRoleArn" | "ChainableRamRoleArn"
        ) {
            continue;
        }

        let mut ak = p
            .access_key_id
            .clone()
            .unwrap_or_default()
            .trim()
            .to_string();
        let mut sk = p
            .access_key_secret
            .clone()
            .unwrap_or_default()
            .trim()
            .to_string();
        if (ak.is_empty() || sk.is_empty())
            && let Some(src_name) = p.source_profile.as_deref()
            && let Some(src) = by_name.get(src_name)
        {
            if ak.is_empty() {
                ak = src
                    .access_key_id
                    .clone()
                    .unwrap_or_default()
                    .trim()
                    .to_string();
            }
            if sk.is_empty() {
                sk = src
                    .access_key_secret
                    .clone()
                    .unwrap_or_default()
                    .trim()
                    .to_string();
            }
        }
        if ak.is_empty() || sk.is_empty() {
            continue;
        }

        let region = normalize_aliyun_oss_region(p.region_id.as_deref());
        let id = format!("aliyun:{}", p.name);
        let role_arn = p
            .ram_role_arn
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        let session_token = p
            .sts_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let profile = AccountProfile {
            uuid: uuid::Uuid::new_v4().to_string(),
            provider: ProviderKind::AliyunOss,
            name: p.name.clone(),
            remark: Some(format!("Imported from Aliyun CLI ({mode})")),
            access_key: ak.clone(),
            secret_key: sk,
            session_token,
            region: Some(region.clone()),
            ram_role_arn: role_arn.clone(),
            ram_session_name: p
                .ram_session_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            sts_region: p
                .sts_region
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            ..Default::default()
        };

        out.push(ParsedCliRecord {
            summary: CliProfileSummary {
                id,
                provider: "aliyun".to_string(),
                source: "aliyun-cli".to_string(),
                name: p.name.clone(),
                mode,
                region,
                ak_preview: mask_ak(&ak),
                ram_role_arn: role_arn,
                account_id: None,
                is_current: p.name == current,
            },
            profile,
        });
    }
    out
}

fn parse_ossutil_records(raw: &str) -> Vec<ParsedCliRecord> {
    let mut ak = String::new();
    let mut sk = String::new();
    let mut sts = String::new();
    let mut region = String::new();
    let mut endpoint = String::new();

    for line in raw.lines() {
        let clean = line.trim();
        if clean.is_empty()
            || clean.starts_with('#')
            || clean.starts_with(';')
            || clean.starts_with('[')
        {
            continue;
        }
        let Some((k, v)) = clean.split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        match key {
            "accessKeyID" => ak = val.to_string(),
            "accessKeySecret" => sk = val.to_string(),
            "stsToken" => sts = val.to_string(),
            "region" => region = val.to_string(),
            "endpoint" => endpoint = val.to_string(),
            _ => {}
        }
    }

    if ak.is_empty() || sk.is_empty() {
        return Vec::new();
    }

    let norm_region = normalize_aliyun_oss_region(if !region.is_empty() {
        Some(region.as_str())
    } else if !endpoint.is_empty() {
        Some(endpoint.as_str())
    } else {
        None
    });
    let explicit_ep = if endpoint.is_empty() || endpoint.ends_with(".aliyuncs.com") {
        None
    } else {
        Some(endpoint)
    };
    let mode = if sts.is_empty() { "AK" } else { "StsToken" };

    vec![ParsedCliRecord {
        summary: CliProfileSummary {
            id: "ossutil:default".to_string(),
            provider: "aliyun".to_string(),
            source: "ossutil".to_string(),
            name: "ossutil (default)".to_string(),
            mode: mode.to_string(),
            region: norm_region.clone(),
            ak_preview: mask_ak(&ak),
            ram_role_arn: None,
            account_id: None,
            is_current: false,
        },
        profile: AccountProfile {
            uuid: uuid::Uuid::new_v4().to_string(),
            provider: ProviderKind::AliyunOss,
            name: "ossutil".to_string(),
            remark: Some(format!("Imported from ~/.ossutilconfig ({mode})")),
            access_key: ak,
            secret_key: sk,
            session_token: if sts.is_empty() { None } else { Some(sts) },
            endpoint: explicit_ep,
            region: Some(norm_region),
            ..Default::default()
        },
    }]
}

fn read_cf_default_account_id() -> Option<String> {
    if let Ok(env_id) = std::env::var("CLOUDFLARE_ACCOUNT_ID")
        && !env_id.trim().is_empty()
    {
        return Some(env_id.trim().to_string());
    }
    let home = dirs::home_dir()?;
    let cfg_path = home.join(".config").join("cf").join("config.json");
    let raw = std::fs::read_to_string(cfg_path).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    val.get("defaults")
        .and_then(|d| d.get("accountId"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn parse_cf_auth_list_output(raw: &str, default_account_id: Option<&str>) -> Vec<ParsedCliRecord> {
    let mut json_slice = raw.trim();
    if !json_slice.starts_with('[') && !json_slice.starts_with('{') {
        if let Some(pos) = raw.find('[') {
            json_slice = raw[pos..].trim();
        } else {
            return Vec::new();
        }
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(json_slice) else {
        return Vec::new();
    };
    let arr = val
        .as_array()
        .or_else(|| val.get("profiles").and_then(|v| v.as_array()));
    let Some(items) = arr else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in items {
        let (name, is_cur, item_acc) = match item {
            serde_json::Value::String(s) => (s.trim().to_string(), false, None),
            serde_json::Value::Object(map) => {
                let n = map
                    .get("name")
                    .or_else(|| map.get("profile"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let cur = map
                    .get("active")
                    .or_else(|| map.get("current"))
                    .or_else(|| map.get("isCurrent"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let acc = map
                    .get("accountId")
                    .or_else(|| map.get("account_id"))
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string);
                (n, cur, acc)
            }
            _ => continue,
        };
        if name.is_empty() {
            continue;
        }
        let account_id = item_acc.or_else(|| default_account_id.map(ToString::to_string));
        let display = format!("Cloudflare R2 ({name})");
        let profile = AccountProfile {
            uuid: uuid::Uuid::new_v4().to_string(),
            provider: ProviderKind::CloudflareR2,
            name: display.clone(),
            remark: Some("Imported from `cf` CLI OAuth".to_string()),
            region: Some("auto".to_string()),
            account_id: account_id.clone(),
            force_path_style: true,
            cf_profile: Some(name.clone()),
            ..Default::default()
        };
        out.push(ParsedCliRecord {
            summary: CliProfileSummary {
                id: format!("cf:{name}"),
                provider: "r2".to_string(),
                source: "cf-cli".to_string(),
                name: display,
                mode: "OAuth Profile".to_string(),
                region: "auto".to_string(),
                ak_preview: format!("cf:{name}"),
                ram_role_arn: None,
                account_id,
                is_current: is_cur,
            },
            profile,
        });
    }
    out
}

fn collect_cf_cli_records() -> Vec<ParsedCliRecord> {
    let mut records = Vec::new();
    let default_account_id = read_cf_default_account_id();

    if let Ok(tok) = std::env::var("CLOUDFLARE_API_TOKEN")
        && !tok.trim().is_empty()
    {
        let token = tok.trim().to_string();
        records.push(ParsedCliRecord {
            summary: CliProfileSummary {
                id: "cf-env:default".to_string(),
                provider: "r2".to_string(),
                source: "cf-env".to_string(),
                name: "Cloudflare R2 (CLOUDFLARE_API_TOKEN)".to_string(),
                mode: "API Token".to_string(),
                region: "auto".to_string(),
                ak_preview: mask_ak(&token),
                ram_role_arn: None,
                account_id: default_account_id.clone(),
                is_current: true,
            },
            profile: AccountProfile {
                uuid: uuid::Uuid::new_v4().to_string(),
                provider: ProviderKind::CloudflareR2,
                name: "Cloudflare R2 (Env)".to_string(),
                remark: Some("Imported from CLOUDFLARE_API_TOKEN".to_string()),
                region: Some("auto".to_string()),
                account_id: default_account_id.clone(),
                force_path_style: true,
                cf_api_token: Some(token),
                ..Default::default()
            },
        });
    }

    if let Some(cf_bin) = oss_sdk::r2_api::find_cf_binary()
        && let Ok(out) = std::process::Command::new(cf_bin)
            .args(["auth", "list"])
            .output()
        && out.status.success()
    {
        let stdout = String::from_utf8_lossy(&out.stdout);
        records.extend(parse_cf_auth_list_output(
            &stdout,
            default_account_id.as_deref(),
        ));
    }

    records
}

pub(crate) fn collect_local_cli_records() -> Vec<ParsedCliRecord> {
    let mut records = Vec::new();
    if let Some(home) = dirs::home_dir() {
        let aliyun_path = home.join(".aliyun").join("config.json");
        if let Ok(raw) = std::fs::read_to_string(aliyun_path) {
            records.extend(parse_aliyun_cli_records(&raw));
        }
        let ossutil_path = home.join(".ossutilconfig");
        if let Ok(raw) = std::fs::read_to_string(ossutil_path) {
            records.extend(parse_ossutil_records(&raw));
        }
    }
    records.extend(collect_cf_cli_records());
    deduplicate_cli_records(records)
}

/// Drops redundant `ossutil` entries when they share the exact same credential as an `aliyun-cli` profile.
fn deduplicate_cli_records(records: Vec<ParsedCliRecord>) -> Vec<ParsedCliRecord> {
    let mut out = Vec::with_capacity(records.len());
    for rec in records {
        if rec.summary.source == "ossutil"
            && !rec.profile.access_key.is_empty()
            && out.iter().any(|prev: &ParsedCliRecord| {
                prev.summary.source == "aliyun-cli"
                    && prev.profile.provider == rec.profile.provider
                    && prev.profile.access_key == rec.profile.access_key
                    && prev.profile.ram_role_arn == rec.profile.ram_role_arn
            })
        {
            continue;
        }
        out.push(rec);
    }
    out
}

/// Scans `~/.aliyun/config.json`, `~/.ossutilconfig`, and local Cloudflare CLI state,
/// returning deduplicated, masked profile summaries.
pub fn detect_local_cli_profiles() -> Vec<CliProfileSummary> {
    collect_local_cli_records()
        .into_iter()
        .map(|r| r.summary)
        .collect()
}

pub(crate) fn import_cli_records_into_state(
    state: &mut PersistedAppState,
    records: Vec<ParsedCliRecord>,
    ids: &[String],
) -> Result<CliImportReport, String> {
    let filter_all = ids.is_empty();
    let mut report = CliImportReport {
        imported_count: 0,
        names: Vec::new(),
    };

    for rec in records {
        if !filter_all && !ids.iter().any(|id| id == &rec.summary.id) {
            continue;
        }
        let incoming = rec.profile;
        let existing_idx = state.accounts.iter().position(|a| {
            a.provider == incoming.provider
                && (a.name == incoming.name
                    || (incoming.provider == ProviderKind::AliyunOss
                        && !incoming.access_key.is_empty()
                        && a.access_key == incoming.access_key
                        && a.ram_role_arn == incoming.ram_role_arn)
                    || (incoming.provider == ProviderKind::CloudflareR2
                        && incoming.cf_profile.is_some()
                        && a.cf_profile == incoming.cf_profile))
        });

        let assigned_uuid = if let Some(idx) = existing_idx {
            let keep_uuid = state.accounts[idx].uuid.clone();
            let keep_name = state.accounts[idx].name.clone();
            let keep_custom = state.accounts[idx].default_custom_domain.clone();
            let keep_bucket = state.accounts[idx].default_bucket.clone();
            let keep_scoped = state.accounts[idx].scoped_buckets.clone();
            let keep_ro = state.accounts[idx].read_only;

            let mut updated = incoming.clone();
            updated.uuid = keep_uuid.clone();
            if rec.summary.source == "ossutil" && !keep_name.trim().is_empty() {
                updated.name = keep_name;
            }
            if keep_custom.is_some() {
                updated.default_custom_domain = keep_custom;
            }
            if keep_bucket.is_some() {
                updated.default_bucket = keep_bucket;
            }
            if !keep_scoped.is_empty() {
                updated.scoped_buckets = keep_scoped;
            }
            updated.read_only = keep_ro;
            let final_name = updated.name.clone();
            state.accounts[idx] = updated;
            (keep_uuid, final_name)
        } else {
            let u = incoming.uuid.clone();
            let n = incoming.name.clone();
            state.accounts.push(incoming);
            (u, n)
        };

        if state.active_account_id.is_none() || rec.summary.is_current {
            state.active_account_id = Some(assigned_uuid.0);
        }
        report.imported_count += 1;
        report.names.push(assigned_uuid.1);
    }

    if report.imported_count == 0 {
        return Err("No matching Aliyun CLI / ossutil profiles found".to_string());
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_aliyun_cli_and_ossutil_and_deduplicates_imports() {
        let cli_json = r#"{
          "current": "prod-ops",
          "profiles": [
            {
              "name": "prod-ops",
              "mode": "AK",
              "access_key_id": "LTAI5tSource12345",
              "access_key_secret": "SecretSourceXYZ",
              "region_id": "cn-hangzhou"
            },
            {
              "name": "readonly-role",
              "mode": "ChainableRamRoleArn",
              "source_profile": "prod-ops",
              "ram_role_arn": "acs:ram::123456:role/oss-ro",
              "ram_session_name": "desktop-ro",
              "region_id": "cn-hongkong"
            }
          ]
        }"#;

        let recs = parse_aliyun_cli_records(cli_json);
        assert_eq!(recs.len(), 2);
        assert_eq!(recs[0].summary.region, "oss-cn-hangzhou");
        assert!(recs[0].summary.is_current);
        assert!(!recs[0].summary.ak_preview.contains("12345"));
        assert_eq!(recs[1].summary.region, "oss-cn-hongkong");
        assert_eq!(
            recs[1].profile.ram_role_arn.as_deref(),
            Some("acs:ram::123456:role/oss-ro")
        );
        assert_eq!(recs[1].profile.access_key, "LTAI5tSource12345");

        let ossutil_ini = r#"[Credentials]
endpoint=oss-cn-shanghai.aliyuncs.com
accessKeyID=LTAI5tUtilKey9999
accessKeySecret=UtilSecret
region=cn-shanghai
"#;
        let util_recs = parse_ossutil_records(ossutil_ini);
        assert_eq!(util_recs.len(), 1);
        assert_eq!(util_recs[0].summary.region, "oss-cn-shanghai");
        assert_eq!(util_recs[0].profile.endpoint, None);

        let mut state = PersistedAppState::default();
        let rep1 = import_cli_records_into_state(&mut state, recs.clone(), &[]).unwrap();
        assert_eq!(rep1.imported_count, 2);
        assert_eq!(state.accounts.len(), 2);

        // Re-importing updates in place without duplicating entries
        let rep2 = import_cli_records_into_state(&mut state, recs, &[]).unwrap();
        assert_eq!(rep2.imported_count, 2);
        assert_eq!(state.accounts.len(), 2);

        // Parse `cf auth list` output with Unicode CLI banner
        let cf_out = "🍊☁️  cf · v1.0.0-rc.6\n──────────────────────\n[\n  {\"name\":\"demo-cf-profile\",\"active\":true}\n]\n";
        let cf_recs = parse_cf_auth_list_output(cf_out, Some("0123456789abcdef0123456789abcdef"));
        assert_eq!(cf_recs.len(), 1);
        assert_eq!(cf_recs[0].summary.provider, "r2");
        assert_eq!(
            cf_recs[0].profile.cf_profile.as_deref(),
            Some("demo-cf-profile")
        );
        assert_eq!(
            cf_recs[0].profile.account_id.as_deref(),
            Some("0123456789abcdef0123456789abcdef")
        );

        let cf_rep = import_cli_records_into_state(&mut state, cf_recs, &[]).unwrap();
        assert_eq!(cf_rep.imported_count, 1);
        assert_eq!(state.accounts.len(), 3);

        // ossutil sharing the same AK as an aliyun-cli profile is deduplicated out,
        // whereas distinct ossutil AK is preserved.
        let dup_ossutil_ini = r#"[Credentials]
endpoint=oss-cn-hangzhou.aliyuncs.com
accessKeyID=LTAI5tSource12345
accessKeySecret=SecretSourceXYZ
region=cn-hangzhou
"#;
        let mut combined = parse_aliyun_cli_records(cli_json);
        combined.extend(parse_ossutil_records(dup_ossutil_ini));
        let deduped = deduplicate_cli_records(combined);
        assert_eq!(deduped.len(), 2);

        let mut distinct_combined = parse_aliyun_cli_records(cli_json);
        distinct_combined.extend(util_recs.clone());
        let kept = deduplicate_cli_records(distinct_combined);
        assert_eq!(kept.len(), 3);

        // Importing matching ossutil directly must preserve existing named account
        let dup_recs = parse_ossutil_records(dup_ossutil_ini);
        let dup_rep = import_cli_records_into_state(&mut state, dup_recs, &[]).unwrap();
        assert_eq!(dup_rep.names, vec!["prod-ops".to_string()]);
        assert_eq!(state.accounts[0].name, "prod-ops");
    }

    #[test]
    fn app_data_dir_and_load_state_work_outside_nsh_graph() {
        let dir = app_data_dir();
        assert!(dir.ends_with("com.solarhell.oss-client") || dir.ends_with("oss-client-data"));
        let _ = load_persisted_state();
        let _ = load_persisted_transfers();
    }
}
