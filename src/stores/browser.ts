import { Clipboard, computed, signal } from "nsh";
import type { DataTableSort } from "nsh/base";
import { t } from "nsh/i18n";
import {
  type DirectoryStats,
  detectPreviewKind,
  formatCopyValue,
  formatObjectAclInfo,
  nativeApi,
  type ObjectHead,
  type ObjectItem,
} from "../services/native";
import { toast, type BreadcrumbSegment } from "../ui";
import { activeAccount } from "./accounts";
import { activeBucket, activeBucketInfo, currentBucketPref, currentScopedRootPrefix } from "./buckets";
import { settings } from "./settings";

export const prefix = signal("");
export const rawObjects = signal<ObjectItem[]>([]);
export const fullIndexObjects = signal<ObjectItem[] | null>(null);
export const loadingObjects = signal(false);
export const loadingMore = signal(false);
export const hasMore = signal(false);
export const nextToken = signal<string | null>(null);

export const indexingJobId = signal<string | null>(null);
export const isIndexing = computed(() => indexingJobId() !== null);

export type ModifiedRangePreset = "all" | "24h" | "7d" | "30d" | "custom";

export const searchQuery = signal("");
export const filterExt = signal<"all" | "image" | "doc" | "archive" | "video">("all");
export const filterAcl = signal<"all" | "private" | "public">("all");
export const minSizeKb = signal<number>(0);
export const maxSizeMb = signal<number>(0);
export const modifiedRange = signal<ModifiedRangePreset>("all");
export const modifiedAfter = signal("");
export const modifiedBefore = signal("");
export const sortState = signal<DataTableSort | null>(null);
export const objectAclMap = signal<Record<string, string>>({});
export const dirStatsMap = signal<Record<string, DirectoryStats>>({});
export const dirStatsLoading = signal<Record<string, boolean>>({});

export function normalizeDirPrefix(pfx: string): string {
  const clean = pfx.replace(/^\/+|\/+$/g, "");
  return clean ? `${clean}/` : "";
}

export function dirStatsKey(accountId: string, bucket: string, targetPrefix: string): string {
  return `${accountId}::${bucket}::${normalizeDirPrefix(targetPrefix)}`;
}

export const hasActiveFilters = computed(
  () =>
    filterExt() !== "all" ||
    filterAcl() !== "all" ||
    minSizeKb() > 0 ||
    maxSizeMb() > 0 ||
    modifiedRange() !== "all",
);

export function clearAllFilters() {
  filterExt.set("all");
  filterAcl.set("all");
  minSizeKb.set(0);
  maxSizeMb.set(0);
  modifiedRange.set("all");
  modifiedAfter.set("");
  modifiedBefore.set("");
}

function parseDateBoundaryMs(ymd: string, endOfDay: boolean): number | null {
  const clean = ymd.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = endOfDay
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    Number.isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return null;
  }
  return d.getTime();
}

function resolveObjectModifiedMs(item: ObjectItem): number | null {
  if (typeof item.last_modified_ms === "number" && Number.isFinite(item.last_modified_ms)) {
    return item.last_modified_ms;
  }
  if (item.last_modified) {
    const ms = Date.parse(item.last_modified);
    if (!Number.isNaN(ms)) return ms;
  }
  return null;
}

export const selectedKeys = signal<string[]>([]);
export const focusedKey = signal<string | null>(null);

// Inspector signals
export const inspectorOpen = signal(settings().inspector_open);
export const headMeta = signal<ObjectHead | null>(null);
export const previewText = signal<string | null>(null);
export const previewImageUrl = signal<string | null>(null);
export const previewLoading = signal(false);
export const signedUrl = signal<string | null>(null);
export const signedExpiry = signal<number>(settings().expires_secs || 3600);
export const useCustomDomainForSign = signal(true);

export const currentItemMap = computed(() => {
  const source = fullIndexObjects() ?? rawObjects();
  const map = new Map<string, ObjectItem>();
  for (const item of source) {
    map.set(item.key, item);
  }
  return map;
});

export const inspectedItem = computed<ObjectItem | null>(() => {
  const fk = focusedKey();
  if (fk) {
    const found = currentItemMap().get(fk);
    if (found && !found.is_dir) return found;
  }
  for (const k of selectedKeys()) {
    const found = currentItemMap().get(k);
    if (found && !found.is_dir) return found;
  }
  return null;
});

export const selectedFolder = computed<ObjectItem | null>(() => {
  const fk = focusedKey();
  if (fk) {
    const found = currentItemMap().get(fk);
    if (found && found.is_dir) return found;
  }
  for (const k of selectedKeys()) {
    const found = currentItemMap().get(k);
    if (found && found.is_dir) return found;
  }
  return null;
});

export const currentDirSummary = computed(() => {
  const source = fullIndexObjects() ?? rawObjects();
  let folderCount = 0;
  let fileCount = 0;
  let totalBytes = 0;
  for (const item of source) {
    if (item.is_dir) {
      folderCount += 1;
    } else {
      fileCount += 1;
      totalBytes += item.size;
    }
  }
  return {
    folderCount,
    fileCount,
    totalBytes,
    truncated: hasMore() && !fullIndexObjects(),
  };
});

export async function loadDirectoryStats(targetPrefix: string) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  const norm = normalizeDirPrefix(targetPrefix);
  const key = dirStatsKey(acc.uuid, bkt, norm);
  if (dirStatsLoading()[key]) return;
  dirStatsLoading.set({ ...dirStatsLoading(), [key]: true });
  try {
    const stats = await nativeApi.directoryStats(acc.uuid, bkt, norm);
    if (activeAccount()?.uuid !== acc.uuid || activeBucket() !== bkt) return;
    dirStatsMap.set({ ...dirStatsMap(), [key]: stats });
  } catch (err) {
    toast.error(t("browser.dirStats"), String(err));
  } finally {
    dirStatsLoading.set({ ...dirStatsLoading(), [key]: false });
  }
}

function matchesCategory(key: string, cat: "all" | "image" | "doc" | "archive" | "video"): boolean {
  if (cat === "all") return true;
  const lower = key.toLowerCase();
  if (cat === "image") return /\.(png|jpe?g|gif|webp|bmp|svg|ico|avif)$/.test(lower);
  if (cat === "doc") return /\.(md|markdown|txt|pdf|docx?|xlsx?|pptx?|csv|json|ya?ml)$/.test(lower);
  if (cat === "archive") return /\.(zip|tar|gz|tgz|7z|rar|bz2|xz)$/.test(lower);
  if (cat === "video") return /\.(mp4|mov|webm|mkv|avi|mp3|wav|flac|m4a)$/.test(lower);
  return true;
}

export const filteredObjects = computed<ObjectItem[]>(() => {
  const source = fullIndexObjects() ?? rawObjects();
  const q = searchQuery().trim().toLowerCase();
  const cat = filterExt();
  const minBytes = minSizeKb() * 1024;
  const maxBytes = maxSizeMb() > 0 ? maxSizeMb() * 1024 * 1024 : Infinity;
  const range = modifiedRange();
  const nowMs = Date.now();
  let minTimeMs: number | null = null;
  let maxTimeMs: number | null = null;
  if (range === "24h") minTimeMs = nowMs - 24 * 3600 * 1000;
  else if (range === "7d") minTimeMs = nowMs - 7 * 24 * 3600 * 1000;
  else if (range === "30d") minTimeMs = nowMs - 30 * 24 * 3600 * 1000;
  else if (range === "custom") {
    minTimeMs = parseDateBoundaryMs(modifiedAfter(), false);
    maxTimeMs = parseDateBoundaryMs(modifiedBefore(), true);
  }
  const curSort = sortState();

  const list = source.filter((item) => {
    if (q && !item.name.toLowerCase().includes(q) && !item.key.toLowerCase().includes(q)) {
      return false;
    }
    if (!item.is_dir && !matchesCategory(item.key, cat)) {
      return false;
    }
    if (!item.is_dir && filterAcl() !== "all") {
      const aclInfo = formatObjectAclInfo(
        objectAclMap()[item.key],
        activeBucketInfo()?.acl,
        settings().locale,
      );
      if (!aclInfo) return false;
      if (filterAcl() === "private" && aclInfo.isPublic) return false;
      if (filterAcl() === "public" && !aclInfo.isPublic) return false;
    }
    if (!item.is_dir) {
      if (minBytes > 0 && item.size < minBytes) return false;
      if (maxBytes < Infinity && item.size > maxBytes) return false;
      if (minTimeMs !== null || maxTimeMs !== null) {
        const mtime = resolveObjectModifiedMs(item);
        if (mtime === null) return false;
        if (minTimeMs !== null && mtime < minTimeMs) return false;
        if (maxTimeMs !== null && mtime > maxTimeMs) return false;
      }
    }
    return true;
  });

  if (!curSort) return list;

  const dirFactor = curSort.direction === "descending" ? -1 : 1;
  return [...list].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    switch (curSort.key) {
      case "size":
        return (a.size - b.size) * dirFactor;
      case "modified":
        return ((a.last_modified_ms ?? 0) - (b.last_modified_ms ?? 0)) * dirFactor;
      case "kind":
        return extOf(a).localeCompare(extOf(b)) * dirFactor;
      default:
        return a.name.localeCompare(b.name) * dirFactor;
    }
  });
});

export function extOf(item: ObjectItem): string {
  if (item.is_dir) return "folder";
  const idx = item.name.lastIndexOf(".");
  return idx > 0 ? item.name.slice(idx + 1).toLowerCase() : "file";
}

export const breadcrumbs = computed<BreadcrumbSegment[]>(() => {
  const root = currentScopedRootPrefix();
  const cur = prefix().replace(/^\/+/, "");
  const effective = cur.startsWith(root) ? cur : root;
  const segments: BreadcrumbSegment[] = root
    ? [{ label: root.replace(/\/+$/, ""), prefix: root }]
    : [{ label: t("browser.root"), prefix: "" }];
  const rel = root ? effective.slice(root.length) : effective;
  if (!rel) return segments;
  const parts = rel.split("/").filter(Boolean);
  let acc = root;
  for (const part of parts) {
    acc += `${part}/`;
    segments.push({ label: part, prefix: acc });
  }
  return segments;
});

export async function loadObjects(reset = true) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) {
    rawObjects.set([]);
    objectAclMap.set({});
    hasMore.set(false);
    nextToken.set(null);
    return;
  }

  if (reset) {
    fullIndexObjects.set(null);
    objectAclMap.set({});
    selectedKeys.set([]);
    focusedKey.set(null);
    loadingObjects.set(true);
  } else {
    loadingMore.set(true);
  }

  try {
    const root = currentScopedRootPrefix();
    const curPrefix = prefix();
    const activePrefix = root && !curPrefix.startsWith(root) ? root : curPrefix;
    if (activePrefix !== curPrefix) {
      prefix.set(activePrefix);
    }
    const page = await nativeApi.listObjectsPage(acc.uuid, {
      bucket: bkt,
      prefix: activePrefix,
      delimiter: "/",
      continuation_token: reset ? null : nextToken(),
      max_keys: settings().paging || 200,
    });
    if (reset) {
      rawObjects.set(page.items);
    } else {
      rawObjects.set([...rawObjects(), ...page.items]);
    }
    hasMore.set(page.is_truncated);
    nextToken.set(page.next_continuation_token ?? null);
    if (settings().auto_fetch_object_acl !== false) {
      void hydrateObjectAcls(acc.uuid, bkt, page.items);
    }
  } catch (err) {
    toast.error(t("app.refresh"), String(err));
  } finally {
    loadingObjects.set(false);
    loadingMore.set(false);
  }
}

export async function navigatePrefix(nextPrefix: string) {
  const root = currentScopedRootPrefix();
  const clamped = root && !nextPrefix.startsWith(root) ? root : nextPrefix;
  prefix.set(clamped);
  await loadObjects(true);
}

export async function goUpPrefix() {
  const root = currentScopedRootPrefix();
  const cur = prefix().replace(/\/+$/, "");
  if (!cur) return;
  const curWithSlash = `${cur}/`;
  if (root && curWithSlash.length <= root.length) return;
  const idx = cur.lastIndexOf("/");
  const parent = idx >= 0 ? cur.slice(0, idx + 1) : "";
  await navigatePrefix(root && parent.length < root.length ? root : parent);
}

export async function startFullIndex() {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  indexingJobId.set(jobId);
  try {
    const all = await nativeApi.fullIndexBucket(acc.uuid, bkt, prefix(), jobId);
    fullIndexObjects.set(all);
    toast.success(t("browser.loadAllIndex"), `${all.length} objects`);
  } catch (err) {
    if (!String(err).toLowerCase().includes("cancelled")) {
      toast.error(t("browser.loadAllIndex"), String(err));
    }
  } finally {
    indexingJobId.set(null);
  }
}

export function cancelFullIndex() {
  const id = indexingJobId();
  if (id) {
    nativeApi.cancelFullIndex(id);
    indexingJobId.set(null);
  }
}

export function selectObjectKey(key: string, toggle = false) {
  focusedKey.set(key);
  if (!toggle) {
    selectedKeys.set([key]);
  } else {
    const cur = selectedKeys();
    selectedKeys.set(cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]);
  }
  const item = currentItemMap().get(key);
  if (item && !item.is_dir) {
    void loadInspectorFor(item);
  } else {
    headMeta.set(null);
    previewText.set(null);
    previewImageUrl.set(null);
    signedUrl.set(null);
  }
}

export function clearSelection() {
  selectedKeys.set([]);
  focusedKey.set(null);
  headMeta.set(null);
  previewText.set(null);
  previewImageUrl.set(null);
  signedUrl.set(null);
}

export async function loadInspectorFor(item: ObjectItem) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt || item.is_dir) return;

  previewLoading.set(true);
  headMeta.set(null);
  previewText.set(null);
  previewImageUrl.set(null);

  try {
    const pref = currentBucketPref();
    const link = nativeApi.presignUrl(acc.uuid, {
      bucket: bkt,
      key: item.key,
      expires_secs: signedExpiry(),
      custom_domain: useCustomDomainForSign() ? pref.custom_domain : null,
      image_style: pref.image_style,
    });
    signedUrl.set(link);

    const kind = detectPreviewKind(item.key);
    const [head, text] = await Promise.all([
      nativeApi.headObject(acc.uuid, bkt, item.key).catch(() => null),
      kind === "code" || kind === "markdown"
        ? nativeApi.readPreviewText(acc.uuid, bkt, item.key, 128 * 1024).catch(() => null)
        : Promise.resolve(null),
    ]);
    headMeta.set(head);
    if (head?.acl) {
      objectAclMap.set({ ...objectAclMap(), [item.key]: head.acl });
    }
    previewText.set(text);
    if (kind === "image") {
      // Signed URL works directly for private and public buckets alike.
      previewImageUrl.set(
        nativeApi.presignUrl(acc.uuid, {
          bucket: bkt,
          key: item.key,
          expires_secs: 900,
          custom_domain: null,
        }),
      );
    }
  } finally {
    previewLoading.set(false);
  }
}

export async function updateObjectAcl(key: string, acl: string) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  await nativeApi.putObjectAcl(acc.uuid, bkt, key, acl);
  objectAclMap.set({ ...objectAclMap(), [key]: acl });
  const curHead = headMeta();
  if (curHead && curHead.key === key) {
    headMeta.set({ ...curHead, acl });
  }
  toast.success(t("inspector.aclUpdated"), key.split("/").pop() || key);
}

async function hydrateObjectAcls(accountId: string, bucket: string, items: ObjectItem[]) {
  const keys = items.filter((it) => !it.is_dir).map((it) => it.key);
  if (keys.length === 0) return;
  const map = await nativeApi.objectAclsBatch(accountId, bucket, keys);
  if (activeAccount()?.uuid !== accountId || activeBucket() !== bucket) return;
  if (Object.keys(map).length > 0) {
    objectAclMap.set({ ...objectAclMap(), ...map });
  }
}

export async function loadCurrentPageObjectAcls() {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  const items = fullIndexObjects() ?? rawObjects();
  await hydrateObjectAcls(acc.uuid, bkt, items);
}

export function regenerateSignedUrl() {
  const acc = activeAccount();
  const bkt = activeBucket();
  const item = inspectedItem();
  if (!acc || !bkt || !item) return;
  const pref = currentBucketPref();
  const link = nativeApi.presignUrl(acc.uuid, {
    bucket: bkt,
    key: item.key,
    expires_secs: signedExpiry(),
    custom_domain: useCustomDomainForSign() ? pref.custom_domain : null,
    image_style: pref.image_style,
  });
  signedUrl.set(link);
  return link;
}

export async function copyObjectLinks(keys: string[], mode: "url" | "markdown", signed = false) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt || keys.length === 0) return;
  const pref = currentBucketPref();
  const lines = keys.map((k) => {
    const name = k.split("/").pop() || k;
    const rawUrl = signed
      ? nativeApi.presignUrl(acc.uuid, {
          bucket: bkt,
          key: k,
          expires_secs: settings().expires_secs || 3600,
          custom_domain: pref.custom_domain,
          image_style: pref.image_style,
        })
      : nativeApi.publicUrl(acc.uuid, {
          bucket: bkt,
          key: k,
          custom_domain: pref.custom_domain,
          image_style: pref.image_style,
        });
    return formatCopyValue(rawUrl, name, mode);
  });
  await Clipboard.writeText(lines.join("\n"));
  toast.success(t("app.copied"), `${lines.length}`);
}

export async function exportObjectUrls(keys: string[]) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt || keys.length === 0) return;
  const pref = currentBucketPref();
  const lines = keys.map((k) =>
    nativeApi.publicUrl(acc.uuid, {
      bucket: bkt,
      key: k,
      custom_domain: pref.custom_domain,
      image_style: pref.image_style,
    }),
  );
  const savePath = await nativeApi.pickSaveFile(`${bkt}-urls.txt`, t("browser.exportUrls"));
  if (!savePath) return;
  nativeApi.writeTextFile(savePath, lines.join("\n"));
  toast.success(t("browser.exportUrls"), savePath);
}

export async function createFolderAtPrefix(folderName: string) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  const clean = folderName.trim().replace(/^\/+|\/+$/g, "");
  if (!clean) return;
  await nativeApi.createFolder(acc.uuid, bkt, `${prefix()}${clean}/`);
  toast.success(t("browser.newFolder"), clean);
  await loadObjects(true);
}

export async function renameOrMoveObject(srcKey: string, dstKey: string, dstBucket?: string) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  await nativeApi.renameOrMove(acc.uuid, bkt, srcKey, dstBucket ?? bkt, dstKey);
  toast.success(t("app.rename"), dstKey);
  await loadObjects(true);
}

export async function deleteObjectKeys(keys: string[]) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt || keys.length === 0) return;
  const count = await nativeApi.deleteObjects(acc.uuid, bkt, keys);
  toast.success(t("app.delete"), `${count}`);
  selectedKeys.set([]);
  await loadObjects(true);
}

export async function restoreArchiveObject(key: string, days = 2) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  await nativeApi.restoreObject(acc.uuid, bkt, key, days);
  toast.success(t("browser.restoreArchive"), key);
  await loadObjects(true);
}
