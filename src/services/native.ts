import { OssBridge } from "oss-native";
import { t } from "nsh/i18n";

export type ProviderId =
  | "aliyun"
  | "r2"
  | "tos"
  | "aws"
  | "cos"
  | "kodo"
  | "custom_s3";

export interface RegionPreset {
  id: string;
  label: string;
}

export interface ProviderPreset {
  id: ProviderId;
  display_name: string;
  default_region: string;
  default_force_path_style: boolean;
  needs_account_id: boolean;
  supports_aliyun_extensions: boolean;
  regions: RegionPreset[];
}

export interface ScopedBucket {
  bucket: string;
  region?: string | null;
  prefix?: string | null;
}

export interface CliProfileSummary {
  id: string;
  provider?: string;
  source: string;
  name: string;
  mode: string;
  region: string;
  ak_preview: string;
  ram_role_arn?: string | null;
  account_id?: string | null;
  is_current: boolean;
}

export interface AccountProfile {
  uuid: string;
  provider: ProviderId;
  name: string;
  remark?: string | null;
  access_key: string;
  secret_key: string;
  session_token?: string | null;
  endpoint?: string | null;
  region?: string | null;
  account_id?: string | null;
  force_path_style: boolean;
  proxy_url?: string | null;
  default_custom_domain?: string | null;
  default_bucket?: string | null;
  scoped_buckets?: ScopedBucket[];
  read_only?: boolean;
  ram_role_arn?: string | null;
  ram_session_name?: string | null;
  ram_external_id?: string | null;
  sts_region?: string | null;
  sts_expiration?: string | null;
  cf_api_token?: string | null;
  cf_profile?: string | null;
  r2_jurisdiction?: string | null;
}

export interface AppSettings {
  theme: "system" | "light" | "dark";
  locale: "zh-CN" | "en";
  paging: number;
  show_type: "table" | "grid";
  hidden_del_btn: boolean;
  delete_no_ask: boolean;
  upload_no_ask: boolean;
  is_overwrite: boolean;
  auto_copy_after_upload: boolean;
  copy_type: "url" | "markdown";
  paste_naming: "timestamp" | "uuid" | "datetime_rand";
  expires_secs: number;
  download_dir: string;
  global_proxy: string;
  tray_account_id?: string | null;
  tray_bucket?: string | null;
  tray_prefix?: string | null;
  launch_at_login: boolean;
  inspector_open: boolean;
  queue_open: boolean;
  auto_fetch_object_acl?: boolean;
}

export interface BucketPref {
  custom_domain?: string | null;
  image_style?: string | null;
  last_prefix?: string | null;
}

export interface PersistedAppState {
  accounts: AccountProfile[];
  active_account_id?: string | null;
  bucket_prefs: Record<string, BucketPref>;
  settings: AppSettings;
}

export interface BucketSummary {
  name: string;
  location?: string | null;
  region?: string | null;
  creation_date?: string | null;
  extranet_endpoint?: string | null;
  intranet_endpoint?: string | null;
  storage_class?: string | null;
}

export interface BucketStat {
  storage_bytes: number;
  object_count: number;
  multipart_upload_count?: number | null;
  archive_storage_bytes?: number | null;
  standard_storage_bytes?: number | null;
  standard_object_count?: number | null;
  ia_storage_bytes?: number | null;
  ia_object_count?: number | null;
  archive_object_count?: number | null;
  cold_archive_storage_bytes?: number | null;
  cold_archive_object_count?: number | null;
  deep_cold_archive_storage_bytes?: number | null;
  deep_cold_archive_object_count?: number | null;
}

export interface BucketReferer {
  allow_empty_referer: boolean;
  allow_truncate_query_string?: boolean | null;
  referer_list: string[];
  referer_blacklist: string[];
}

export interface BucketEncryption {
  sse_algorithm: string;
  kms_master_key_id?: string | null;
  kms_data_encryption?: string | null;
}

export interface LifecycleTransition {
  days?: number | null;
  date?: string | null;
  storage_class: string;
}

export interface LifecycleRule {
  id?: string | null;
  prefix: string;
  status: string;
  expiration_days?: number | null;
  expiration_date?: string | null;
  transitions: LifecycleTransition[];
}

export interface BucketTag {
  key: string;
  value: string;
}

export interface MetaQueryStatus {
  state: string;
  phase?: string | null;
  create_time?: string | null;
  update_time?: string | null;
}

export interface BucketInfo {
  name: string;
  location?: string | null;
  creation_date?: string | null;
  acl?: string | null;
  storage_class?: string | null;
  data_redundancy_type?: string | null;
  transfer_acceleration?: boolean | null;
  extranet_endpoint?: string | null;
  intranet_endpoint?: string | null;
  versioning?: string | null;
  block_public_access?: boolean | null;
}

export interface CnameInfo {
  domain: string;
  status: string;
  last_modified?: string | null;
  certificate_status?: string | null;
}

export interface CorsRule {
  id?: string | null;
  allowed_origins: string[];
  allowed_methods: string[];
  allowed_headers: string[];
  expose_headers: string[];
  max_age_seconds?: number | null;
}

export interface MultipartUploadItem {
  key: string;
  upload_id: string;
  initiated?: string | null;
  storage_class?: string | null;
}

export interface BucketDetailsBundle {
  stat: BucketStat | null;
  info: BucketInfo | null;
  cnames: CnameInfo[];
  cors: CorsRule[];
  multipart_uploads: MultipartUploadItem[];
  referer?: BucketReferer | null;
  encryption?: BucketEncryption | null;
  lifecycle?: LifecycleRule[];
  tags?: BucketTag[];
  meta_query?: MetaQueryStatus | null;
}

export interface ObjectItem {
  key: string;
  name: string;
  is_dir: boolean;
  size: number;
  last_modified?: string | null;
  last_modified_ms?: number | null;
  etag?: string | null;
  storage_class?: string | null;
  restore_status?: string | null;
}

export interface ListObjectsPage {
  bucket: string;
  prefix: string;
  items: ObjectItem[];
  is_truncated: boolean;
  next_continuation_token?: string | null;
}

export interface ObjectHead {
  key: string;
  content_length: number;
  content_type?: string | null;
  etag?: string | null;
  last_modified?: string | null;
  storage_class?: string | null;
  crc64?: string | null;
  restore_status?: string | null;
  acl?: string | null;
  metadata: Record<string, string>;
}

export interface StorageClassStat {
  storage_class: string;
  object_count: number;
  total_bytes: number;
}

export interface DirectoryStats {
  prefix: string;
  object_count: number;
  total_bytes: number;
  subdir_count: number;
  truncated: boolean;
  by_storage_class: StorageClassStat[];
  source?: string | null;
}

export interface ConnectionReport {
  ok: boolean;
  endpoint: string;
  bucket_count: number;
  latency_ms: number;
  message?: string | null;
  capabilities: {
    supports_bucket_stat: boolean;
    supports_bucket_info: boolean;
    supports_cname: boolean;
    supports_cors: boolean;
    supports_multipart_cleanup: boolean;
    supports_restore_archive: boolean;
    supports_crc64: boolean;
  };
}

export interface TransferTaskRecord {
  id: string;
  kind: "upload" | "download" | "fetch";
  status: "queued" | "running" | "paused" | "completed" | "failed" | "cancelled";
  account_id: string;
  bucket: string;
  key: string;
  file_name: string;
  local_path?: string | null;
  source_url?: string | null;
  transferred_bytes: number;
  total_bytes: number;
  speed_bps: number;
  error?: string | null;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface TransferQueueSnapshot {
  tasks: TransferTaskRecord[];
  active_count: number;
  queued_count: number;
  completed_count: number;
  failed_count: number;
}

export type SyncMode = "merge" | "cloud_overwrite_local" | "local_overwrite_cloud";

export interface SyncDiffItem {
  relative_path: string;
  remote_key: string;
  local_path: string;
  kind: "upload" | "download" | "local_trash" | "remote_delete" | "unchanged";
  bytes: number;
  reason: string;
}

export interface SyncPlan {
  bucket: string;
  remote_prefix: string;
  local_dir: string;
  mode: SyncMode;
  items: SyncDiffItem[];
  upload_count: number;
  download_count: number;
  local_trash_count: number;
  remote_delete_count: number;
  unchanged_count: number;
  transfer_bytes: number;
}

export interface SyncReport {
  succeeded: number;
  failed: string[];
  log_path: string;
}

export const nativeApi = {
  sdkVersion: () => OssBridge.sdkVersion(),
  providerPresets: (): ProviderPreset[] => JSON.parse(OssBridge.providerPresetsJson()),
  loadState: (): PersistedAppState => JSON.parse(OssBridge.loadStateJson()),
  saveSettings: (settings: AppSettings) => OssBridge.saveSettingsJson(JSON.stringify(settings)),
  saveBucketPref: (accountId: string, bucket: string, pref: BucketPref) =>
    OssBridge.saveBucketPref(accountId, bucket, JSON.stringify(pref)),
  upsertAccount: (profile: AccountProfile): PersistedAppState =>
    JSON.parse(OssBridge.upsertAccountJson(JSON.stringify(profile))),
  removeAccount: (uuid: string): PersistedAppState =>
    JSON.parse(OssBridge.removeAccount(uuid)),
  setActiveAccount: (uuid: string | null) => OssBridge.setActiveAccount(uuid),

  detectCliProfiles: async (): Promise<CliProfileSummary[]> => {
    try {
      return JSON.parse(await OssBridge.detectCliProfiles());
    } catch {
      return [];
    }
  },
  importCliProfiles: async (
    ids: string[],
  ): Promise<{ state: PersistedAppState; report: { imported_count: number; names: string[] } }> =>
    JSON.parse(await OssBridge.importCliProfiles(JSON.stringify(ids))),

  cacheDir: () => OssBridge.cacheDir(),
  defaultDownloadsDir: () => OssBridge.defaultDownloadsDir(),
  formatPasteFilename: (rule: string, ext = "png") => OssBridge.formatPasteFilename(rule, ext),

  testConnection: async (profile: AccountProfile, globalProxy?: string): Promise<ConnectionReport> =>
    JSON.parse(await OssBridge.testConnection(JSON.stringify(profile), globalProxy || null)),

  listBuckets: async (accountId: string): Promise<BucketSummary[]> =>
    JSON.parse(await OssBridge.listBuckets(accountId)),

  deleteBucket: async (bucketAccountId: string, bucket: string) =>
    OssBridge.deleteBucket(bucketAccountId, bucket),

  bucketDetails: async (accountId: string, bucket: string): Promise<BucketDetailsBundle> =>
    JSON.parse(await OssBridge.bucketDetails(accountId, bucket)),

  bucketInfosBatch: async (accountId: string, buckets: string[]): Promise<Record<string, BucketInfo>> => {
    if (buckets.length === 0) return {};
    try {
      return JSON.parse(await OssBridge.bucketInfosBatch(accountId, JSON.stringify(buckets)));
    } catch {
      return {};
    }
  },

  putBucketCors: async (accountId: string, bucket: string, rules: CorsRule[]) =>
    OssBridge.putBucketCors(accountId, bucket, JSON.stringify(rules)),

  abortMultipart: async (accountId: string, bucket: string, key: string, uploadId: string) =>
    OssBridge.abortMultipart(accountId, bucket, key, uploadId),

  restoreObject: async (accountId: string, bucket: string, key: string, days: number) =>
    OssBridge.restoreObject(accountId, bucket, key, days),

  listObjectsPage: async (
    accountId: string,
    params: {
      bucket: string;
      prefix: string;
      delimiter?: string | null;
      continuation_token?: string | null;
      max_keys?: number;
    },
  ): Promise<ListObjectsPage> =>
    JSON.parse(await OssBridge.listObjectsPage(accountId, JSON.stringify(params))),

  fullIndexBucket: async (
    accountId: string,
    bucket: string,
    prefix: string,
    jobId: string,
  ): Promise<ObjectItem[]> => JSON.parse(await OssBridge.fullIndexBucket(accountId, bucket, prefix, jobId)),

  cancelFullIndex: (jobId: string) => OssBridge.cancelFullIndex(jobId),

  headObject: async (accountId: string, bucket: string, key: string): Promise<ObjectHead> =>
    JSON.parse(await OssBridge.headObject(accountId, bucket, key)),

  objectAclsBatch: async (
    accountId: string,
    bucket: string,
    keys: string[],
  ): Promise<Record<string, string>> => {
    if (keys.length === 0) return {};
    try {
      return JSON.parse(await OssBridge.objectAclsBatch(accountId, bucket, JSON.stringify(keys)));
    } catch {
      return {};
    }
  },

  putObjectAcl: async (accountId: string, bucket: string, key: string, acl: string) =>
    OssBridge.putObjectAcl(accountId, bucket, key, acl),

  directoryStats: async (
    accountId: string,
    bucket: string,
    prefix: string,
  ): Promise<DirectoryStats> =>
    JSON.parse(await OssBridge.directoryStats(accountId, bucket, prefix)),

  readPreviewText: async (accountId: string, bucket: string, key: string, maxBytes = 128 * 1024) =>
    OssBridge.readPreviewText(accountId, bucket, key, maxBytes),

  createFolder: async (accountId: string, bucket: string, key: string) =>
    OssBridge.createFolder(accountId, bucket, key),

  renameOrMove: async (
    accountId: string,
    srcBucket: string,
    srcKey: string,
    dstBucket: string,
    dstKey: string,
  ) => OssBridge.renameOrMove(accountId, srcBucket, srcKey, dstBucket, dstKey),

  deleteObjects: async (accountId: string, bucket: string, keys: string[]) =>
    OssBridge.deleteObjects(accountId, bucket, keys),

  presignUrl: (
    accountId: string,
    opts: {
      bucket: string;
      key: string;
      method?: string;
      expires_secs?: number;
      custom_domain?: string | null;
      image_style?: string | null;
      response_content_disposition?: string | null;
    },
  ) => OssBridge.presignUrl(accountId, JSON.stringify(opts)),

  publicUrl: (
    accountId: string,
    opts: {
      bucket: string;
      key: string;
      custom_domain?: string | null;
      image_style?: string | null;
    },
  ) => OssBridge.publicUrl(accountId, JSON.stringify(opts)),

  transfersSignal: () => OssBridge.transfersSignal(),

  enqueueUploads: (accountId: string, bucket: string, prefix: string, paths: string[], overwrite: boolean) =>
    OssBridge.enqueueUploads(accountId, bucket, prefix, paths, overwrite),

  enqueueClipboardBytes: (
    accountId: string,
    bucket: string,
    prefix: string,
    fileName: string,
    bytesB64: string,
    overwrite: boolean,
  ) => OssBridge.enqueueClipboardBytes(accountId, bucket, prefix, fileName, bytesB64, overwrite),

  enqueueUrlFetch: (accountId: string, bucket: string, key: string, sourceUrl: string) =>
    OssBridge.enqueueUrlFetch(accountId, bucket, key, sourceUrl),

  enqueueDownloads: (
    accountId: string,
    bucket: string,
    requests: { key: string; destPath: string; size: number }[],
  ) => OssBridge.enqueueDownloads(accountId, bucket, JSON.stringify(requests)),

  pauseTransfer: (taskId: string) => OssBridge.pauseTransfer(taskId),
  resumeTransfer: (accountId: string, taskId: string) => OssBridge.resumeTransfer(accountId, taskId),
  cancelTransfer: (taskId: string) => OssBridge.cancelTransfer(taskId),
  pauseAllTransfers: () => OssBridge.pauseAllTransfers(),
  clearFinishedTransfers: () => OssBridge.clearFinishedTransfers(),

  computeSyncDiff: async (
    accountId: string,
    bucket: string,
    remotePrefix: string,
    localDir: string,
    mode: SyncMode,
  ): Promise<SyncPlan> =>
    JSON.parse(await OssBridge.computeSyncDiff(accountId, bucket, remotePrefix, localDir, mode)),

  executeSync: async (accountId: string, plan: SyncPlan): Promise<SyncReport> =>
    JSON.parse(await OssBridge.executeSync(accountId, JSON.stringify(plan))),

  cancelSync: () => OssBridge.cancelSync(),

  pickFiles: (multiple = true, title?: string) => OssBridge.pickFiles(multiple, title ?? null),
  pickFolders: (multiple = false, title?: string) => OssBridge.pickFolders(multiple, title ?? null),
  pickSaveFile: (defaultName: string, title?: string) =>
    OssBridge.pickSaveFile(defaultName, title ?? null),
  revealPath: (path: string) => OssBridge.revealLocalPath(path),
  openPath: (path: string) => OssBridge.openLocalPath(path),
  writeTextFile: (path: string, content: string) => OssBridge.writeTextFile(path, content),
  readTextFile: (path: string) => OssBridge.readTextFile(path),
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "";
  return `${formatBytes(bps)}/s`;
}

export function formatTimestamp(ms?: number | null, iso?: string | null): string {
  if (ms && ms > 0) {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  if (iso) {
    return iso.slice(0, 16).replace("T", " ");
  }
  return "—";
}

export type PreviewKind = "image" | "markdown" | "code" | "binary";

export function detectPreviewKind(key: string): PreviewKind {
  const lower = key.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/.test(lower)) return "image";
  if (/\.(md|markdown|mdx)$/.test(lower)) return "markdown";
  if (/\.(json|ya?ml|toml|ts|tsx|js|jsx|rs|py|go|css|html|xml|txt|log|csv|sh|env|sql|conf|ini)$/.test(lower)) {
    return "code";
  }
  return "binary";
}

export function bucketPrefKey(accountId: string, bucket: string): string {
  return `${accountId}::${bucket}`;
}

export function formatCopyValue(url: string, name: string, copyType: "url" | "markdown"): string {
  return copyType === "markdown" ? `![${name}](${url})` : url;
}

export function providerBadgeShort(id: ProviderId): string {
  switch (id) {
    case "aliyun":
      return "OSS";
    case "r2":
      return "R2";
    case "tos":
      return "TOS";
    case "aws":
      return "S3";
    case "cos":
      return "COS";
    case "kodo":
      return "Kodo";
    case "custom_s3":
      return "S3";
  }
}

export function statusLabel(status: TransferTaskRecord["status"]): string {
  switch (status) {
    case "queued":
      return t("transfers.queued");
    case "running":
      return t("transfers.running");
    case "paused":
      return t("transfers.paused");
    case "completed":
      return t("transfers.completed");
    case "failed":
      return t("transfers.failed");
    case "cancelled":
      return t("transfers.cancelled");
  }
}

const REGION_NAMES: Record<string, [string, string, string, string]> = {
  "cn-hangzhou": ["华东1 (杭州)", "杭州", "China East 1 (Hangzhou)", "Hangzhou"],
  "cn-shanghai": ["华东2 (上海)", "上海", "China East 2 (Shanghai)", "Shanghai"],
  "cn-nanjing": ["华东5 (南京)", "南京", "China East 5 (Nanjing)", "Nanjing"],
  "cn-fuzhou": ["华东6 (福州)", "福州", "China East 6 (Fuzhou)", "Fuzhou"],
  "cn-wuhan-lr": ["华中1 (武汉)", "武汉", "China Central 1 (Wuhan)", "Wuhan"],
  "cn-qingdao": ["华北1 (青岛)", "青岛", "China North 1 (Qingdao)", "Qingdao"],
  "cn-beijing": ["华北2 (北京)", "北京", "China North 2 (Beijing)", "Beijing"],
  "cn-zhangjiakou": ["华北3 (张家口)", "张家口", "China North 3 (Zhangjiakou)", "Zhangjiakou"],
  "cn-huhehaote": ["华北5 (呼和浩特)", "呼和浩特", "China North 5 (Hohhot)", "Hohhot"],
  "cn-wulanchabu": ["华北6 (乌兰察布)", "乌兰察布", "China North 6 (Ulanqab)", "Ulanqab"],
  "cn-shenzhen": ["华南1 (深圳)", "深圳", "China South 1 (Shenzhen)", "Shenzhen"],
  "cn-heyuan": ["华南2 (河源)", "河源", "China South 2 (Heyuan)", "Heyuan"],
  "cn-guangzhou": ["华南3 (广州)", "广州", "China South 3 (Guangzhou)", "Guangzhou"],
  "cn-chengdu": ["西南1 (成都)", "成都", "China Southwest 1 (Chengdu)", "Chengdu"],
  "cn-hongkong": ["中国香港", "香港", "Hong Kong", "Hong Kong"],
  "ap-southeast-1": ["新加坡", "新加坡", "Singapore", "Singapore"],
  "ap-southeast-3": ["马来西亚 (吉隆坡)", "吉隆坡", "Kuala Lumpur", "Kuala Lumpur"],
  "ap-southeast-5": ["印度尼西亚 (雅加达)", "雅加达", "Jakarta", "Jakarta"],
  "ap-southeast-6": ["菲律宾 (马尼拉)", "马尼拉", "Manila", "Manila"],
  "ap-southeast-7": ["泰国 (曼谷)", "曼谷", "Bangkok", "Bangkok"],
  "ap-northeast-1": ["日本 (东京)", "东京", "Tokyo", "Tokyo"],
  "ap-northeast-2": ["韩国 (首尔)", "首尔", "Seoul", "Seoul"],
  "us-west-1": ["美国 (硅谷)", "硅谷", "US West 1 (Silicon Valley)", "Silicon Valley"],
  "us-east-1": ["美国 (弗吉尼亚)", "弗吉尼亚", "US East 1 (Virginia)", "Virginia"],
  "eu-central-1": ["德国 (法兰克福)", "法兰克福", "Frankfurt", "Frankfurt"],
  "eu-west-1": ["英国 (伦敦)", "伦敦", "London", "London"],
  "me-east-1": ["阿联酋 (迪拜)", "迪拜", "Dubai", "Dubai"],
  auto: ["全球自动 (Auto)", "自动", "Global Auto", "Auto"],
  wnam: ["北美西部 (WNAM)", "北美西", "W. North America", "WNAM"],
  enam: ["北美东部 (ENAM)", "北美东", "E. North America", "ENAM"],
  weur: ["西欧 (WEUR)", "西欧", "Western Europe", "WEUR"],
  eeur: ["东欧 (EEUR)", "东欧", "Eastern Europe", "EEUR"],
  apac: ["亚太 (APAC)", "亚太", "Asia Pacific", "APAC"],
  eu: ["欧盟辖区 (EU)", "欧盟", "EU Jurisdiction", "EU"],
  fedramp: ["FedRAMP 辖区", "FedRAMP", "FedRAMP", "FedRAMP"],
};

export function normalizeRegionCode(raw?: string | null): string {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return "";
  return s.replace(/^oss-/, "").replace(/-internal$/, "");
}

function isZhLocale(locale?: string): boolean {
  return (locale ?? "").toLowerCase().startsWith("zh");
}

export function formatRegionLabel(raw?: string | null, locale?: string): string {
  const norm = normalizeRegionCode(raw);
  if (!norm) return "—";
  const hit = REGION_NAMES[norm];
  if (hit) return isZhLocale(locale) ? hit[0] : hit[2];
  return (raw ?? norm).trim();
}

export function formatRegionShort(raw?: string | null, locale?: string): string {
  const norm = normalizeRegionCode(raw);
  if (!norm) return "—";
  const hit = REGION_NAMES[norm];
  if (hit) return isZhLocale(locale) ? hit[1] : hit[3];
  return norm;
}

export function formatAclInfo(
  acl?: string | null,
  locale?: string,
): { label: string; tone: "neutral" | "warn" | "danger"; isPublic: boolean } | null {
  const raw = (acl ?? "").trim().toLowerCase();
  if (!raw) return null;
  const zh = isZhLocale(locale);
  if (raw === "public-read-write") {
    return { label: zh ? "公共读写" : "Public R/W", tone: "danger", isPublic: true };
  }
  if (raw === "public-read") {
    return { label: zh ? "公共读" : "Public Read", tone: "warn", isPublic: true };
  }
  if (raw === "private" || raw === "default") {
    return { label: zh ? "私有" : "Private", tone: "neutral", isPublic: false };
  }
  return { label: acl!.trim(), tone: "neutral", isPublic: false };
}

export function formatObjectAclInfo(
  objectAcl?: string | null,
  bucketAcl?: string | null,
  locale?: string,
): { label: string; tone: "neutral" | "warn" | "danger"; isPublic: boolean; inherited: boolean } | null {
  const raw = (objectAcl ?? "").trim().toLowerCase();
  const zh = isZhLocale(locale);
  if (!raw || raw === "default") {
    const base = formatAclInfo(bucketAcl, locale);
    if (!base) {
      return raw === "default"
        ? { label: zh ? "继承 Bucket" : "Inherited", tone: "neutral", isPublic: false, inherited: true }
        : null;
    }
    return {
      label: zh ? `${base.label} (继承)` : `${base.label} (Inherited)`,
      tone: base.tone,
      isPublic: base.isPublic,
      inherited: true,
    };
  }
  const parsed = formatAclInfo(raw, locale);
  return parsed ? { ...parsed, inherited: false } : null;
}

export function formatStorageClassLabel(sc?: string | null, locale?: string): string {
  const raw = (sc ?? "").trim();
  if (!raw) return "—";
  const zh = isZhLocale(locale);
  switch (raw.toLowerCase()) {
    case "standard":
      return zh ? "标准存储" : "Standard";
    case "ia":
    case "standard_ia":
      return zh ? "低频访问" : "IA";
    case "archive":
      return zh ? "归档存储" : "Archive";
    case "coldarchive":
      return zh ? "冷归档" : "Cold Archive";
    case "deepcoldarchive":
      return zh ? "深度冷归档" : "Deep Cold";
    default:
      return raw;
  }
}

export function formatRedundancyLabel(r?: string | null, locale?: string): string {
  const raw = (r ?? "").trim().toUpperCase();
  if (!raw) return "—";
  const zh = isZhLocale(locale);
  if (raw === "LRS") return zh ? "本地冗余" : "LRS";
  if (raw === "ZRS") return zh ? "同城冗余" : "ZRS";
  return raw;
}

export interface BucketStatClassRow {
  key: string;
  label: string;
  objectCount: number | null;
  bytes: number;
}

export function bucketStatBreakdown(
  stat: BucketStat | null | undefined,
  locale?: string,
): BucketStatClassRow[] {
  if (!stat) return [];
  const entries: { key: string; bytes?: number | null; count?: number | null }[] = [
    { key: "Standard", bytes: stat.standard_storage_bytes, count: stat.standard_object_count },
    { key: "IA", bytes: stat.ia_storage_bytes, count: stat.ia_object_count },
    { key: "Archive", bytes: stat.archive_storage_bytes, count: stat.archive_object_count },
    {
      key: "ColdArchive",
      bytes: stat.cold_archive_storage_bytes,
      count: stat.cold_archive_object_count,
    },
    {
      key: "DeepColdArchive",
      bytes: stat.deep_cold_archive_storage_bytes,
      count: stat.deep_cold_archive_object_count,
    },
  ];
  const hasNonZeroOther = entries.slice(1).some((e) => (e.bytes ?? 0) > 0 || (e.count ?? 0) > 0);
  const rows: BucketStatClassRow[] = [];
  for (const e of entries) {
    const bytes = e.bytes ?? 0;
    const count = e.count ?? null;
    const include =
      e.key === "Standard"
        ? (e.bytes != null && (bytes > 0 || (count ?? 0) > 0 || hasNonZeroOther))
        : bytes > 0 || (count ?? 0) > 0;
    if (include) {
      rows.push({
        key: e.key,
        label: formatStorageClassLabel(e.key, locale),
        objectCount: count,
        bytes,
      });
    }
  }
  return rows;
}
