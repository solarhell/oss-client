import { List, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { formatBytes, nativeApi, type SyncDiffItem, type SyncMode } from "../../services/native";
import { activeBucket } from "../../stores/buckets";
import {
  abortSyncRun,
  applySyncPlan,
  computeSyncDiff,
  pickSyncLocalFolder,
  syncComputing,
  syncError,
  syncExecuting,
  syncLocalDir,
  syncMode,
  syncPlan,
  syncRemotePrefix,
  syncReport,
} from "../../stores/sync";
import { alpha, colors, radius } from "../../theme";
import { Badge, Button, Dialog, Field, Input, Select, toast } from "../../ui";

export function SyncModal(props: { open: boolean; onClose: () => void }) {
  const modeOptions = [
    { value: "merge", title: t("sync.modeMerge") },
    { value: "cloud_overwrite_local", title: t("sync.modeCloudWins") },
    { value: "local_overwrite_cloud", title: t("sync.modeLocalWins") },
  ];

  const handleClose = () => {
    if (syncExecuting()) {
      abortSyncRun();
    }
    props.onClose();
  };

  return (
    <Dialog
      open={props.open}
      onClose={handleClose}
      width={680}
      maxHeight={640}
      title={`${t("sync.title")} · ${activeBucket() ?? ""}`}
      subtitle={t("sync.subtitle")}
      footer={
        <View class="flex-row flex-1 items-center justify-between">
          <View class="flex-row items-center gap-2">
            {syncReport() ? (
              <Button
                size="sm"
                variant="secondary"
                icon="external"
                label={t("sync.openLog")}
                onPress={() => nativeApi.revealPath(syncReport()!.log_path)}
              />
            ) : null}
          </View>
          <View class="flex-row items-center gap-2">
            <Button variant="ghost" label={t("app.close")} onPress={handleClose} />
            <Button
              variant="secondary"
              busy={syncComputing()}
              disabled={syncComputing() || syncExecuting() || !syncLocalDir()}
              label={t("sync.previewDiff")}
              onPress={() => void computeSyncDiff()}
            />
            <Button
              variant={syncMode() === "local_overwrite_cloud" ? "danger" : "primary"}
              busy={syncExecuting()}
              disabled={!syncPlan() || syncPlan()!.items.length === 0 || syncExecuting()}
              label={t("sync.executeSync")}
              onPress={() => void applySyncPlan()}
            />
          </View>
        </View>
      }
    >
      <View style={{ gap: 12 }}>
        <View class="flex-row gap-3">
          <Field label={t("sync.localFolder")} required style={{ flex: 1 }}>
            <View class="flex-row items-center gap-2">
              <Input
                value={syncLocalDir()}
                onChangeText={(v) => {
                  syncLocalDir.set(v);
                  syncPlan.set(null);
                }}
                mono
                placeholder="/Users/name/site-dist"
                style={{ flex: 1 }}
              />
              <Button
                variant="secondary"
                size="sm"
                label={t("app.open")}
                onPress={() => void pickSyncLocalFolder()}
              />
            </View>
          </Field>
          <Field label={t("sync.remotePrefix")} style={{ width: 220 }}>
            <Input
              value={syncRemotePrefix()}
              onChangeText={(v) => {
                syncRemotePrefix.set(v);
                syncPlan.set(null);
              }}
              mono
              placeholder="static/"
            />
          </Field>
        </View>

        <Field label={t("sync.mode")}>
          <Select
            items={modeOptions}
            value={syncMode()}
            onChange={(v) => {
              syncMode.set((v as SyncMode) ?? "merge");
              syncPlan.set(null);
            }}
          />
        </Field>

        {syncError() ? (
          <View
            class="rounded-(--radius-control) border px-3 py-2"
            style={{
              borderRadius: radius.control,
              borderColor: alpha(colors.danger, 0.35),
              backgroundColor: alpha(colors.danger, 0.08),
            }}
          >
            <Text style={{ fontSize: 12, color: colors.danger }}>{syncError()}</Text>
          </View>
        ) : null}

        {syncPlan() ? (
          <View style={{ gap: 8 }}>
            <View class="flex-row flex-wrap items-center gap-2">
              <Badge label={`↑ ${syncPlan()!.upload_count} ${t("sync.uploads")}`} tone="accent" />
              <Badge label={`↓ ${syncPlan()!.download_count} ${t("sync.downloads")}`} tone="info" />
              <Badge label={`Trash ${syncPlan()!.local_trash_count} ${t("sync.localTrash")}`} tone="warn" />
              <Badge label={`× ${syncPlan()!.remote_delete_count} ${t("sync.remoteDelete")}`} tone="danger" />
              <Badge label={`= ${syncPlan()!.unchanged_count} ${t("sync.unchanged")}`} tone="neutral" />
              {syncPlan()!.transfer_bytes > 0 ? (
                <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                  {formatBytes(syncPlan()!.transfer_bytes)}
                </Text>
              ) : null}
            </View>

            <View
              class="rounded-(--radius) border border-line bg-inset"
              style={{ height: 220, borderRadius: radius.inset }}
            >
              {syncPlan()!.items.length === 0 ? (
                <View class="flex-1 items-center justify-center">
                  <Text style={{ fontSize: 13, color: colors.muted }}>
                    Directories are already in sync.
                  </Text>
                </View>
              ) : (
                <List
                  each={syncPlan()!.items}
                  keyExtractor={(item) => `${item.kind}:${item.relative_path}`}
                  estimatedItemSize={34}
                  style={{ flex: 1, padding: 6 }}
                >
                  {(item) => <SyncDiffRow item={item()} />}
                </List>
              )}
            </View>
          </View>
        ) : null}
      </View>
    </Dialog>
  );
}

function SyncDiffRow(props: { item: SyncDiffItem }) {
  const badge = () => {
    switch (props.item.kind) {
      case "upload":
        return { label: "UPLOAD", tone: "accent" as const };
      case "download":
        return { label: "DOWNLOAD", tone: "info" as const };
      case "local_trash":
        return { label: "TRASH", tone: "warn" as const };
      case "remote_delete":
        return { label: "DELETE", tone: "danger" as const };
      default:
        return { label: "KEEP", tone: "neutral" as const };
    }
  };

  return (
    <View
      class="flex-row items-center justify-between gap-2 rounded-[5px] border-b border-line/50 px-2"
      style={{ height: 32 }}
    >
      <View class="flex-row items-center gap-2" style={{ flex: 1, minWidth: 0 }}>
        <Badge label={badge().label} tone={badge().tone} mono />
        <Text style={{ fontSize: 12, color: colors.text, fontFamily: "monospace", numberOfLines: 1, flex: 1 }}>
          {props.item.relative_path}
        </Text>
      </View>
      <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
        {props.item.bytes > 0 ? formatBytes(props.item.bytes) : props.item.reason}
      </Text>
    </View>
  );
}
