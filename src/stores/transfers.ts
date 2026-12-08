import { Clipboard, computed, effect, Notifications, signal } from "nsh";
import { t } from "nsh/i18n";
import {
  formatCopyValue,
  nativeApi,
  type TransferQueueSnapshot,
  type TransferTaskRecord,
} from "../services/native";
import { toast } from "../ui";
import { activeAccount } from "./accounts";
import { activeBucket, currentBucketPref } from "./buckets";
import { loadObjects, prefix } from "./browser";
import { settings } from "./settings";

const emptySnap: TransferQueueSnapshot = {
  tasks: [],
  active_count: 0,
  queued_count: 0,
  completed_count: 0,
  failed_count: 0,
};

const transferAccessorBox = signal<{ get: () => string } | null>(null);
let signalStarted = false;

export function ensureTransfersSignal() {
  if (signalStarted) return;
  signalStarted = true;
  try {
    Promise.resolve(nativeApi.transfersSignal())
      .then((acc) => transferAccessorBox.set({ get: acc }))
      .catch(() => {});
  } catch {
    // Running inside test host or before bridge mount
  }
}

export const queueOpen = signal(settings().queue_open);
export const queueTab = signal<"all" | "active" | "done">("all");

export const transferSnapshot = computed<TransferQueueSnapshot>(() => {
  const box = transferAccessorBox();
  if (!box) return emptySnap;
  try {
    return JSON.parse(box.get()) as TransferQueueSnapshot;
  } catch {
    return emptySnap;
  }
});

export const filteredTransfers = computed<TransferTaskRecord[]>(() => {
  const snap = transferSnapshot();
  const tab = queueTab();
  if (tab === "active") {
    return snap.tasks.filter(
      (x) => x.status === "running" || x.status === "queued" || x.status === "paused",
    );
  }
  if (tab === "done") {
    return snap.tasks.filter(
      (x) => x.status === "completed" || x.status === "failed" || x.status === "cancelled",
    );
  }
  return snap.tasks;
});

const knownCompletedIds = new Set<string>();

export function initTransferCompletionObserver() {
  ensureTransfersSignal();
  for (const x of transferSnapshot().tasks) {
    if (x.status === "completed") knownCompletedIds.add(x.id);
  }
  effect(() => {
    const tasks = transferSnapshot().tasks;
    let needsRefresh = false;
    let latestUpload: TransferTaskRecord | null = null;

    for (const task of tasks) {
      if (task.status === "completed" && !knownCompletedIds.has(task.id)) {
        knownCompletedIds.add(task.id);
        if (task.kind !== "download") {
          latestUpload = task;
          if (task.bucket === activeBucket()) {
            needsRefresh = true;
          }
        }
      }
    }

    if (latestUpload) {
      const s = settings();
      if (s.auto_copy_after_upload) {
        try {
          const pref = currentBucketPref();
          const url = nativeApi.publicUrl(latestUpload.account_id, {
            bucket: latestUpload.bucket,
            key: latestUpload.key,
            custom_domain: pref.custom_domain,
            image_style: pref.image_style,
          });
          const copied = formatCopyValue(url, latestUpload.file_name, s.copy_type);
          void Clipboard.writeText(copied);
          toast.success(t("app.copied"), latestUpload.file_name);
        } catch {
          // ignore if account removed
        }
      }
      Notifications.show({
        id: `upload-${latestUpload.id}`,
        title: t("transfers.completed"),
        body: `${latestUpload.bucket}/${latestUpload.key}`,
      }).catch(() => {});
    }

    if (needsRefresh) {
      void loadObjects(true);
    }
  });
}

export async function enqueueUploadPaths(
  paths: string[],
  target?: { accountId?: string; bucket?: string; prefix?: string },
) {
  const accId = target?.accountId ?? activeAccount()?.uuid;
  const bkt = target?.bucket ?? activeBucket();
  const pfx = target?.prefix ?? prefix();
  if (!accId || !bkt || paths.length === 0) return;

  try {
    const ids = await nativeApi.enqueueUploads(accId, bkt, pfx, paths, settings().is_overwrite);
    queueOpen.set(true);
    toast.info(t("app.upload"), `${ids.length}`);
  } catch (err) {
    toast.error(t("app.upload"), String(err));
  }
}

export async function pasteClipboardToUpload() {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) {
    toast.warn(t("accounts.empty"));
    return;
  }

  const files = await Clipboard.readFiles().catch(() => [] as string[]);
  if (files.length > 0) {
    await enqueueUploadPaths(files);
    return;
  }

  const img = await Clipboard.readImage().catch(() => null);
  if (img) {
    try {
      const resp = await fetch(img.url);
      const buf = new Uint8Array(await resp.arrayBuffer());
      const b64 = uint8ToBase64(buf);
      const name = nativeApi.formatPasteFilename(settings().paste_naming, "png");
      await nativeApi.enqueueClipboardBytes(
        acc.uuid,
        bkt,
        prefix(),
        name,
        b64,
        settings().is_overwrite,
      );
      queueOpen.set(true);
      toast.info(t("browser.pasteUpload"), name);
    } catch (err) {
      toast.error(t("browser.pasteUpload"), String(err));
    }
    return;
  }

  toast.warn(t("browser.pasteUpload"), "Clipboard contains no files or image data");
}

export async function startUrlFetch(sourceUrl: string, targetKey: string) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt) return;
  try {
    await nativeApi.enqueueUrlFetch(acc.uuid, bkt, targetKey, sourceUrl);
    queueOpen.set(true);
    toast.info(t("browser.fetchUrl"), targetKey);
  } catch (err) {
    toast.error(t("browser.fetchUrl"), String(err));
  }
}

export async function enqueueBatchDownload(items: { key: string; name: string; size: number }[]) {
  const acc = activeAccount();
  const bkt = activeBucket();
  if (!acc || !bkt || items.length === 0) return;
  const dir = settings().download_dir || nativeApi.defaultDownloadsDir();
  const reqs = items.map((it) => ({
    key: it.key,
    destPath: `${dir.replace(/\/+$/, "")}/${it.name}`,
    size: it.size,
  }));
  try {
    await nativeApi.enqueueDownloads(acc.uuid, bkt, reqs);
    queueOpen.set(true);
    toast.info(t("app.download"), `${reqs.length}`);
  } catch (err) {
    toast.error(t("app.download"), String(err));
  }
}

export function pauseTransfer(id: string) {
  void nativeApi.pauseTransfer(id).catch((err) => toast.error(t("app.pause"), String(err)));
}

export function resumeTransfer(task: TransferTaskRecord) {
  void nativeApi
    .resumeTransfer(task.account_id, task.id)
    .catch((err) => toast.error(t("app.resume"), String(err)));
}

export function cancelTransfer(id: string) {
  void nativeApi.cancelTransfer(id).catch((err) => toast.error(t("app.cancel"), String(err)));
}

export function pauseAllTransfers() {
  void nativeApi
    .pauseAllTransfers()
    .catch((err) => toast.error(t("transfers.pauseAll"), String(err)));
}

export function clearFinishedTransfers() {
  void nativeApi
    .clearFinishedTransfers()
    .catch((err) => toast.error(t("transfers.clearDone"), String(err)));
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += chars[b0 >> 2];
    out += chars[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? chars[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    out += i + 2 < bytes.length ? chars[b2 & 63] : "=";
  }
  return out;
}
