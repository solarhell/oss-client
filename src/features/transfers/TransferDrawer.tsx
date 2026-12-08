import { List, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { formatBytes, formatSpeed, type TransferTaskRecord } from "../../services/native";
import {
  cancelTransfer,
  clearFinishedTransfers,
  filteredTransfers,
  pauseAllTransfers,
  pauseTransfer,
  queueOpen,
  queueTab,
  resumeTransfer,
  transferSnapshot,
} from "../../stores/transfers";
import { nativeApi } from "../../services/native";
import { colors, radius } from "../../theme";
import { Badge, Button, EmptyState, Icon, IconButton, ProgressBar, UnderlineTabs } from "../../ui";

export function TransferDrawer() {
  const snap = () => transferSnapshot();

  return (
    <View class="flex-1 border-t border-border bg-card">
      <View
        class="flex-row items-center justify-between border-b border-line px-3"
        style={{ height: 34 }}
      >
        <View class="flex-row items-center gap-3">
          <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>
            {t("transfers.title")}
          </Text>
          <UnderlineTabs
            options={[
              { id: "all", label: t("transfers.tabAll"), badge: snap().tasks.length },
              {
                id: "active",
                label: t("transfers.tabActive"),
                badge: snap().active_count + snap().queued_count,
              },
              { id: "done", label: t("transfers.tabDone"), badge: snap().completed_count },
            ]}
            value={queueTab()}
            onChange={(id) => queueTab.set(id as "all" | "active" | "done")}
          />
        </View>

        <View class="flex-row items-center gap-1.5">
          {snap().active_count + snap().queued_count > 0 ? (
            <Button
              size="xs"
              variant="ghost"
              icon="pause"
              label={t("transfers.pauseAll")}
              onPress={pauseAllTransfers}
            />
          ) : null}
          {snap().completed_count + snap().failed_count > 0 ? (
            <Button
              size="xs"
              variant="ghost"
              label={t("transfers.clearDone")}
              onPress={clearFinishedTransfers}
            />
          ) : null}
          <IconButton
            icon="close"
            ariaLabel="Collapse Transfer Queue"
            size={24}
            iconSize={13}
            onPress={() => queueOpen.set(false)}
          />
        </View>
      </View>

      {filteredTransfers().length === 0 ? (
        <EmptyState icon="upload" title={t("transfers.empty")} />
      ) : (
        <List
          each={filteredTransfers()}
          keyExtractor={(item) => item.id}
          estimatedItemSize={44}
          style={{ flex: 1, paddingHorizontal: 10, paddingVertical: 6 }}
        >
          {(task) => <TransferRow task={task()} />}
        </List>
      )}
    </View>
  );
}

function TransferRow(props: { task: TransferTaskRecord }) {
  const pct = () => {
    const tsk = props.task;
    if (tsk.status === "completed") return 100;
    if (tsk.total_bytes <= 0) return tsk.status === "running" ? 45 : 0;
    return Math.min(100, Math.round((tsk.transferred_bytes / tsk.total_bytes) * 100));
  };

  const statusTone = () => {
    switch (props.task.status) {
      case "completed":
        return "up" as const;
      case "failed":
        return "danger" as const;
      case "paused":
        return "warn" as const;
      case "running":
        return "accent" as const;
      default:
        return "neutral" as const;
    }
  };

  const canPause = () =>
    props.task.status === "running" || props.task.status === "queued";
  const canResume = () =>
    props.task.status === "paused" ||
    props.task.status === "failed" ||
    props.task.status === "cancelled";

  return (
    <View
      class="flex-row items-center gap-3 rounded-(--radius-control) border border-line/60 bg-inset px-3"
      style={{ height: 40, marginBottom: 4, borderRadius: radius.control }}
    >
      <Icon
        name={props.task.kind === "download" ? "download" : "upload"}
        size={14}
        tint={colors.muted}
      />
      <View style={{ width: 200, minWidth: 120, gap: 1 }}>
        <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
          {props.task.file_name}
        </Text>
        <Text style={{ fontSize: 11, color: colors.muted, fontFamily: "monospace", numberOfLines: 1 }}>
          {`${props.task.bucket}/${props.task.key}`}
        </Text>
      </View>

      <View style={{ flex: 1, gap: 3 }}>
        <ProgressBar
          value={pct()}
          tone={statusTone() === "neutral" ? "accent" : statusTone()}
          indeterminate={props.task.status === "running" && props.task.total_bytes === 0}
        />
        <View class="flex-row items-center justify-between">
          <Text style={{ fontSize: 11, color: props.task.error ? colors.danger : colors.muted, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
            {props.task.error
              ? props.task.error
              : `${formatBytes(props.task.transferred_bytes)} / ${props.task.total_bytes > 0 ? formatBytes(props.task.total_bytes) : "—"}`}
          </Text>
          <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
            {props.task.speed_bps > 0 ? formatSpeed(props.task.speed_bps) : `${pct()}%`}
          </Text>
        </View>
      </View>

      <Badge label={props.task.status} tone={statusTone()} />

      <View class="flex-row items-center gap-1">
        {canPause() ? (
          <IconButton
            icon="pause"
            ariaLabel={t("app.pause")}
            size={24}
            iconSize={13}
            onPress={() => pauseTransfer(props.task.id)}
          />
        ) : null}
        {canResume() ? (
          <IconButton
            icon={props.task.status === "failed" ? "retry" : "play"}
            ariaLabel={t("app.resume")}
            size={24}
            iconSize={13}
            onPress={() => resumeTransfer(props.task)}
          />
        ) : null}
        {props.task.status !== "completed" ? (
          <IconButton
            icon="close"
            ariaLabel={t("app.cancel")}
            size={24}
            iconSize={13}
            variant="danger"
            onPress={() => cancelTransfer(props.task.id)}
          />
        ) : props.task.kind === "download" && props.task.local_path ? (
          <IconButton
            icon="external"
            ariaLabel={t("app.reveal")}
            size={24}
            iconSize={13}
            onPress={() => nativeApi.revealPath(props.task.local_path!)}
          />
        ) : null}
      </View>
    </View>
  );
}
