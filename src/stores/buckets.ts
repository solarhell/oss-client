import { computed, signal } from "nsh";
import { t } from "nsh/i18n";
import {
  bucketPrefKey,
  nativeApi,
  type BucketDetailsBundle,
  type BucketInfo,
  type BucketPref,
  type BucketSummary,
  type CorsRule,
} from "../services/native";
import { toast } from "../ui";
import { activeAccount } from "./accounts";
import { bucketPrefs } from "./settings";

export { bucketPrefs };

export const buckets = signal<BucketSummary[]>([]);
export const activeBucket = signal<string | null>(null);
export const loadingBuckets = signal(false);
export const bucketError = signal<string | null>(null);
export const bucketDetails = signal<BucketDetailsBundle | null>(null);
export const loadingBucketDetails = signal(false);
export const bucketInfoMap = signal<Record<string, BucketInfo>>({});
export const loadingBucketInfos = signal(false);
export const showBucketSettingsModal = signal(false);

export const activeBucketSummary = computed<BucketSummary | null>(() => {
  const bkt = activeBucket();
  if (!bkt) return null;
  return buckets().find((b) => b.name === bkt) ?? null;
});

export const activeBucketInfo = computed<BucketInfo | null>(() => {
  const bkt = activeBucket();
  if (!bkt) return null;
  return bucketDetails()?.info ?? bucketInfoMap()[bkt] ?? null;
});

async function hydrateBucketInfos(accountId: string, list: BucketSummary[]) {
  if (list.length === 0) return;
  loadingBucketInfos.set(true);
  try {
    const names = list.map((b) => b.name);
    const map = await nativeApi.bucketInfosBatch(accountId, names);
    if (activeAccount()?.uuid !== accountId) return;
    if (Object.keys(map).length > 0) {
      bucketInfoMap.set({ ...bucketInfoMap(), ...map });
    }
  } finally {
    if (activeAccount()?.uuid === accountId) {
      loadingBucketInfos.set(false);
    }
  }
}

export const currentBucketPref = computed<BucketPref>(() => {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return {};
  return bucketPrefs()[bucketPrefKey(acc.uuid, bkt)] ?? {};
});

export function normalizeRootPrefix(raw?: string | null): string {
  const clean = (raw ?? "").trim().replace(/^\/+/, "");
  if (!clean) return "";
  return clean.endsWith("/") ? clean : `${clean}/`;
}

export const currentScopedRootPrefix = computed<string>(() => {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return "";
  const hit = (acc.scoped_buckets ?? []).find((s) => s.bucket === bkt);
  return normalizeRootPrefix(hit?.prefix);
});

export async function refreshBuckets() {
  const acc = activeAccount();
  if (!acc) {
    buckets.set([]);
    activeBucket.set(null);
    bucketInfoMap.set({});
    return;
  }
  loadingBuckets.set(true);
  bucketError.set(null);
  bucketInfoMap.set({});
  try {
    const list = await nativeApi.listBuckets(acc.uuid);
    buckets.set(list);
    const cur = activeBucket();
    const stillExists = cur && list.some((b) => b.name === cur);
    if (!stillExists) {
      const firstScoped = acc.scoped_buckets?.[0]?.bucket;
      const preferred =
        acc.default_bucket && list.some((b) => b.name === acc.default_bucket)
          ? acc.default_bucket
          : firstScoped && list.some((b) => b.name === firstScoped)
            ? firstScoped
            : list[0]?.name ?? null;
      activeBucket.set(preferred);
    }
    await refreshBucketDetails();
    void hydrateBucketInfos(acc.uuid, list);
  } catch (err) {
    const msg = String(err);
    // Scoped single/multi-bucket credentials may deny ListBuckets while allowing configured buckets.
    const scoped = acc.scoped_buckets?.filter((s) => s.bucket.trim()) ?? [];
    if (scoped.length > 0) {
      buckets.set(scoped.map((s) => ({ name: s.bucket, region: s.region })));
      activeBucket.set(scoped[0].bucket);
    } else if (acc.default_bucket) {
      buckets.set([{ name: acc.default_bucket }]);
      activeBucket.set(acc.default_bucket);
    } else {
      buckets.set([]);
      activeBucket.set(null);
      bucketError.set(msg);
      toast.error(t("accounts.failed"), msg);
    }
  } finally {
    loadingBuckets.set(false);
  }
}

export async function selectBucket(name: string) {
  if (activeBucket() === name) return;
  activeBucket.set(name);
  await refreshBucketDetails();
}

export async function refreshBucketDetails() {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) {
    bucketDetails.set(null);
    return;
  }
  loadingBucketDetails.set(true);
  try {
    const bundle = await nativeApi.bucketDetails(acc.uuid, bkt);
    bucketDetails.set(bundle);
    if (bundle.info) {
      bucketInfoMap.set({ ...bucketInfoMap(), [bkt]: bundle.info });
    }
  } catch {
    bucketDetails.set(null);
  } finally {
    loadingBucketDetails.set(false);
  }
}

export async function removeBucket(name: string) {
  const acc = activeAccount();
  if (!acc) return;
  await nativeApi.deleteBucket(acc.uuid, name);
  toast.success(t("buckets.delete"), name);
  if (activeBucket() === name) {
    activeBucket.set(null);
  }
  await refreshBuckets();
}

export function updateCurrentBucketPref(patch: Partial<BucketPref>) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  const key = bucketPrefKey(acc.uuid, bkt);
  const nextPref: BucketPref = { ...currentBucketPref(), ...patch };
  bucketPrefs.set({ ...bucketPrefs(), [key]: nextPref });
  try {
    nativeApi.saveBucketPref(acc.uuid, bkt, nextPref);
  } catch {
    // ignore in mocked mode
  }
}

export async function saveBucketCors(rules: CorsRule[]) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  await nativeApi.putBucketCors(acc.uuid, bkt, rules);
  toast.success(t("buckets.cors"), t("app.save"));
  await refreshBucketDetails();
}

export async function abortBucketMultipart(key: string, uploadId: string) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  await nativeApi.abortMultipart(acc.uuid, bkt, key, uploadId);
  toast.success(t("buckets.cleanupMultipart"), key);
  await refreshBucketDetails();
}
