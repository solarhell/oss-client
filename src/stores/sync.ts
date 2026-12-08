import { signal } from "nsh";
import { t } from "nsh/i18n";
import {
  nativeApi,
  type SyncMode,
  type SyncPlan,
  type SyncReport,
} from "../services/native";
import { toast } from "../ui";
import { activeAccount } from "./accounts";
import { activeBucket } from "./buckets";
import { loadObjects, prefix } from "./browser";

export const syncLocalDir = signal("");
export const syncRemotePrefix = signal("");
export const syncMode = signal<SyncMode>("merge");
export const syncComputing = signal(false);
export const syncPlan = signal<SyncPlan | null>(null);
export const syncExecuting = signal(false);
export const syncReport = signal<SyncReport | null>(null);
export const syncError = signal<string | null>(null);

export function resetSyncDialog() {
  syncRemotePrefix.set(prefix());
  syncPlan.set(null);
  syncReport.set(null);
  syncError.set(null);
}

export async function pickSyncLocalFolder() {
  const folders = await nativeApi.pickFolders(false, t("sync.localFolder"));
  if (folders && folders.length > 0) {
    syncLocalDir.set(folders[0]);
    syncPlan.set(null);
  }
}

export async function computeSyncDiff() {
  const acc = activeAccount();
  const bkt = activeBucket();
  const local = syncLocalDir().trim();
  if (!acc || !bkt || !local) {
    syncError.set("Select a bucket and local directory first");
    return;
  }
  syncComputing.set(true);
  syncError.set(null);
  syncReport.set(null);
  try {
    const plan = await nativeApi.computeSyncDiff(
      acc.uuid,
      bkt,
      syncRemotePrefix(),
      local,
      syncMode(),
    );
    syncPlan.set(plan);
  } catch (err) {
    syncError.set(String(err));
    toast.error(t("sync.previewDiff"), String(err));
  } finally {
    syncComputing.set(false);
  }
}

export async function applySyncPlan() {
  const acc = activeAccount();
  const plan = syncPlan();
  if (!acc || !plan) return;
  syncExecuting.set(true);
  syncError.set(null);
  try {
    const rep = await nativeApi.executeSync(acc.uuid, plan);
    syncReport.set(rep);
    if (rep.failed.length > 0) {
      toast.warn(t("sync.title"), `${rep.succeeded} OK, ${rep.failed.length} failed`);
    } else {
      toast.success(t("sync.title"), `${rep.succeeded} synced`);
    }
    await loadObjects(true);
  } catch (err) {
    syncError.set(String(err));
    toast.error(t("sync.executeSync"), String(err));
  } finally {
    syncExecuting.set(false);
  }
}

export function abortSyncRun() {
  nativeApi.cancelSync();
}
