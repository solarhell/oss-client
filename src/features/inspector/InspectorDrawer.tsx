import { Clipboard, Image, Scroll, Text, View } from "nsh";
import { Editor, TextView } from "nsh/base";
import { t } from "nsh/i18n";
import {
  detectPreviewKind,
  formatAclInfo,
  formatBytes,
  formatObjectAclInfo,
  formatStorageClassLabel,
  formatTimestamp,
  type ObjectItem,
} from "../../services/native";
import { activeAccount, isReadOnlyAccount } from "../../stores/accounts";
import { activeBucket, activeBucketInfo, bucketDetails, currentBucketPref } from "../../stores/buckets";
import {
  currentDirSummary,
  dirStatsKey,
  dirStatsLoading,
  dirStatsMap,
  headMeta,
  inspectedItem,
  inspectorOpen,
  loadDirectoryStats,
  navigatePrefix,
  objectAclMap,
  prefix,
  previewImageUrl,
  previewLoading,
  previewText,
  regenerateSignedUrl,
  restoreArchiveObject,
  selectedFolder,
  signedExpiry,
  signedUrl,
  updateObjectAcl,
  useCustomDomainForSign,
} from "../../stores/browser";
import { settings } from "../../stores/settings";
import { enqueueBatchDownload } from "../../stores/transfers";
import { colors, radius } from "../../theme";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Select,
  Switch,
  toast,
} from "../../ui";

function codeLangFromKey(key: string): string {
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "json":
      return "json";
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
      return "javascript";
    case "rs":
      return "rust";
    case "py":
      return "python";
    case "go":
      return "go";
    case "yml":
    case "yaml":
      return "yaml";
    case "toml":
      return "toml";
    case "html":
      return "html";
    case "css":
      return "css";
    case "xml":
      return "xml";
    case "sql":
      return "sql";
    default:
      return "plaintext";
  }
}

export function InspectorDrawer() {
  const item = () => inspectedItem();
  const folder = () => selectedFolder();

  return (
    <View class="flex-1 border-l border-border bg-card">
      <View
        class="flex-row items-center justify-between border-b border-line px-3"
        style={{ height: 40 }}
      >
        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>
          {t("inspector.title")}
        </Text>
        <IconButton
          icon="close"
          ariaLabel="Hide Inspector"
          size={24}
          iconSize={13}
          onPress={() => inspectorOpen.set(false)}
        />
      </View>

      {item() ? (
        <InspectorBody item={item()!} />
      ) : folder() ? (
        <DirectoryInspectorBody
          targetPrefix={folder()!.key}
          title={`${folder()!.name}/`}
          isSelectedFolder
        />
      ) : activeBucket() ? (
        <DirectoryInspectorBody
          targetPrefix={prefix()}
          title={
            prefix()
              ? `${prefix().replace(/\/+$/, "").split("/").pop() ?? prefix()}/`
              : t("browser.root")
          }
          isSelectedFolder={false}
        />
      ) : (
        <EmptyState icon="info" title={t("inspector.title")} hint={t("inspector.noSelection")} />
      )}
    </View>
  );
}

function InspectorBody(props: { item: ObjectItem }) {
  const kind = () => detectPreviewKind(props.item.key);
  const head = () => headMeta();
  const objectAclRaw = () => head()?.acl ?? objectAclMap()[props.item.key] ?? null;
  const objectAclInfo = () =>
    formatObjectAclInfo(objectAclRaw(), activeBucketInfo()?.acl, settings().locale);
  const bucketAclFallback = () => formatAclInfo(activeBucketInfo()?.acl, settings().locale)?.label;
  const isArchived = () => {
    const sc = (head()?.storage_class ?? props.item.storage_class ?? "").toLowerCase();
    return sc.includes("archive");
  };

  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 12, gap: 14 }}>
        {/* Header summary */}
        <View style={{ gap: 4 }}>
          <View class="flex-row items-center gap-2">
            <Badge label={kind().toUpperCase()} tone="accent" mono />
            {props.item.storage_class ? <Badge label={props.item.storage_class} tone="neutral" /> : null}
            {objectAclInfo() ? <Badge label={objectAclInfo()!.label} tone={objectAclInfo()!.tone} /> : null}
          </View>
          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text, numberOfLines: 2 }}>
            {props.item.name}
          </Text>
          <Text style={{ fontSize: 11, color: colors.muted, fontFamily: "monospace", numberOfLines: 2 }}>
            {props.item.key}
          </Text>
        </View>

        {/* Preview Stage */}
        <View
          class="overflow-hidden rounded-(--radius) border border-line bg-inset"
          style={{ minHeight: 160, borderRadius: radius.inset }}
        >
          {previewLoading() ? (
            <View class="items-center justify-center" style={{ height: 160 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("app.loading")}</Text>
            </View>
          ) : kind() === "image" && previewImageUrl() ? (
            <View class="items-center justify-center p-2" style={{ height: 190 }}>
              <Image
                src={previewImageUrl()!}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            </View>
          ) : kind() === "markdown" && previewText() !== null ? (
            <Scroll style={{ maxHeight: 220, padding: 10 }}>
              <TextView markdown={previewText()!} selectable />
            </Scroll>
          ) : kind() === "code" && previewText() !== null ? (
            <View style={{ height: 220 }}>
              <Editor
                value={previewText()!}
                language={codeLangFromKey(props.item.key)}
                readOnly
                lineNumbers
                softWrap
                fontSize={12}
                style={{ flex: 1 }}
              />
            </View>
          ) : (
            <View class="items-center justify-center p-4" style={{ height: 140, gap: 6 }}>
              <Icon name="file" size={24} tint={colors.muted} />
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {formatBytes(head()?.content_length ?? props.item.size)}
              </Text>
              <Button
                variant="secondary"
                size="xs"
                icon="download"
                label={t("app.download")}
                onPress={() =>
                  enqueueBatchDownload([
                    {
                      key: props.item.key,
                      name: props.item.name,
                      size: head()?.content_length ?? props.item.size,
                    },
                  ])
                }
              />
            </View>
          )}
        </View>

        {isArchived() ? (
          <View class="flex-row items-center justify-between rounded-(--radius-control) border border-warn/30 bg-warn-tint px-2.5 py-2">
            <Text style={{ fontSize: 11, color: colors.warn }}>
              {head()?.restore_status || "Archive storage"}
            </Text>
            <Button
              size="xs"
              variant="secondary"
              label={t("browser.restoreArchive")}
              onPress={() => void restoreArchiveObject(props.item.key, 2)}
            />
          </View>
        ) : null}

        {/* Metadata table with fixed 88px left label spine */}
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 11, fontWeight: "600", letterSpacing: 0.4, color: colors.faint }}>
            {t("inspector.metadata").toUpperCase()}
          </Text>
          <View
            class="rounded-(--radius) border border-line bg-inset px-3 py-2"
            style={{ gap: 6, borderRadius: radius.inset }}
          >
            <MetaRow label={t("inspector.size")} value={formatBytes(head()?.content_length ?? props.item.size)} tabular />
            <MetaRow label={t("inspector.mime")} value={head()?.content_type ?? "—"} mono />
            <MetaRow label={t("inspector.modified")} value={formatTimestamp(props.item.last_modified_ms, head()?.last_modified ?? props.item.last_modified)} tabular />
            <MetaRow label={t("inspector.etag")} value={head()?.etag ?? props.item.etag ?? "—"} mono />
            <MetaRow label={t("inspector.acl")} value={objectAclInfo()?.label ?? "—"} />
            {head()?.crc64 ? <MetaRow label={t("inspector.crc64")} value={head()!.crc64!} mono /> : null}
          </View>
          {!isReadOnlyAccount() ? (
            <Field label={t("inspector.acl")}>
              <Select
                items={[
                  {
                    value: "default",
                    title: bucketAclFallback()
                      ? `${t("inspector.aclDefault")} (${bucketAclFallback()})`
                      : t("inspector.aclDefault"),
                  },
                  { value: "private", title: t("buckets.aclPrivate") },
                  { value: "public-read", title: t("buckets.aclPublicRead") },
                  { value: "public-read-write", title: t("buckets.aclPublicReadWrite") },
                ]}
                value={objectAclRaw() || "default"}
                onChange={(v) => {
                  if (v) void updateObjectAcl(props.item.key, v);
                }}
              />
            </Field>
          ) : null}
        </View>

        {/* Signed Share Link Generator */}
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 11, fontWeight: "600", letterSpacing: 0.4, color: colors.faint }}>
            {t("inspector.signedUrl").toUpperCase()}
          </Text>
          {(() => {
            const refCfg = bucketDetails()?.referer;
            const active = !!refCfg && (refCfg.referer_list.length > 0 || !refCfg.allow_empty_referer);
            return active ? (
              <View class="rounded-(--radius-control) border border-warn/30 bg-warn-tint px-2.5 py-1.5">
                <Text style={{ fontSize: 11, color: colors.warn }}>
                  {t("inspector.refererWarning")}
                </Text>
              </View>
            ) : null;
          })()}
          <Field label={t("inspector.expiresIn")}>
            <Select
              items={[
                { value: "300", title: "5 Minutes (300s)" },
                { value: "3600", title: "1 Hour (3600s)" },
                { value: "86400", title: "24 Hours (86400s)" },
                { value: "604800", title: "7 Days (604800s)" },
              ]}
              value={String(signedExpiry())}
              onChange={(v) => {
                signedExpiry.set(Number(v ?? 3600));
                regenerateSignedUrl();
              }}
            />
          </Field>
          {currentBucketPref().custom_domain ? (
            <Switch
              checked={useCustomDomainForSign()}
              onChange={(v) => {
                useCustomDomainForSign.set(v);
                regenerateSignedUrl();
              }}
              label={t("inspector.useCustomDomain")}
            />
          ) : null}
          <Input value={signedUrl() ?? ""} onChangeText={() => {}} mono />
          <View class="flex-row gap-2">
            <Button
              variant="primary"
              size="sm"
              icon="link"
              label={t("inspector.generateCopy")}
              style={{ flex: 1 }}
              onPress={async () => {
                const url = regenerateSignedUrl();
                if (url) {
                  await Clipboard.writeText(url);
                  toast.success(t("app.copied"));
                }
              }}
            />
            <IconButton
              icon="download"
              ariaLabel={t("app.download")}
              variant="secondary"
              onPress={() =>
                enqueueBatchDownload([
                  {
                    key: props.item.key,
                    name: props.item.name,
                    size: head()?.content_length ?? props.item.size,
                  },
                ])
              }
            />
          </View>
        </View>
      </View>
    </Scroll>
  );
}

function DirectoryInspectorBody(props: {
  targetPrefix: string;
  title: string;
  isSelectedFolder: boolean;
}) {
  const acc = () => activeAccount();
  const bkt = () => activeBucket();
  const statsKey = () =>
    acc() && bkt() ? dirStatsKey(acc()!.uuid, bkt()!, props.targetPrefix) : "";
  const stats = () => (statsKey() ? dirStatsMap()[statsKey()] : undefined);
  const loading = () => (statsKey() ? !!dirStatsLoading()[statsKey()] : false);
  const bucketAcl = () => formatAclInfo(activeBucketInfo()?.acl, settings().locale);
  const levelSum = () => currentDirSummary();
  const fullUri = () => `oss://${bkt() ?? ""}/${props.targetPrefix}`;

  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ padding: 12, gap: 14 }}>
        <View style={{ gap: 6 }}>
          <View class="flex-row items-center gap-2">
            <Badge
              label={
                props.isSelectedFolder
                  ? t("inspector.folderBadge")
                  : t("inspector.currentDirBadge")
              }
              tone="accent"
              mono
            />
            {bucketAcl() ? <Badge label={bucketAcl()!.label} tone={bucketAcl()!.tone} /> : null}
          </View>
          <View class="flex-row items-center gap-2">
            <Icon
              name={props.isSelectedFolder ? "folder" : "folder-open"}
              size={16}
              tint={colors.accent}
            />
            <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text, flex: 1, numberOfLines: 2 }}>
              {props.title}
            </Text>
          </View>
          <View
            class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-line bg-inset px-2.5 py-1.5"
            style={{ borderRadius: radius.inset }}
          >
            <Text
              style={{
                fontSize: 11,
                color: colors.muted,
                fontFamily: "monospace",
                flex: 1,
                numberOfLines: 2,
              }}
            >
              {fullUri()}
            </Text>
            <IconButton
              icon="copy"
              ariaLabel={t("browser.copyPath")}
              size={22}
              iconSize={11}
              onPress={() => {
                Clipboard.writeText(fullUri());
                toast.success(t("app.copied"), fullUri());
              }}
            />
          </View>
          {props.isSelectedFolder ? (
            <Button
              variant="secondary"
              size="sm"
              icon="folder-open"
              label={t("browser.openFolder")}
              onPress={() => void navigatePrefix(props.targetPrefix)}
            />
          ) : null}
        </View>

        {!props.isSelectedFolder ? (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 11, fontWeight: "600", letterSpacing: 0.4, color: colors.faint }}>
              {t("browser.currentDir").toUpperCase()}
            </Text>
            <View
              class="rounded-(--radius) border border-line bg-inset px-3 py-2"
              style={{ gap: 6, borderRadius: radius.inset }}
            >
              <MetaRow label={t("inspector.fullPath")} value={`/${props.targetPrefix}`} mono />
              <MetaRow
                label={t("inspector.totalSubdirs")}
                value={`${levelSum().folderCount}${levelSum().truncated ? "+" : ""}`}
                tabular
              />
              <MetaRow
                label={t("buckets.objects")}
                value={`${levelSum().fileCount}${levelSum().truncated ? "+" : ""}`}
                tabular
              />
              <MetaRow
                label={t("inspector.size")}
                value={`${formatBytes(levelSum().totalBytes)}${levelSum().truncated ? "+" : ""}`}
                tabular
              />
            </View>
          </View>
        ) : null}

        <View style={{ gap: 8 }}>
          <View class="flex-row items-center justify-between gap-2">
            <View class="flex-row items-center gap-1.5">
              <Text style={{ fontSize: 11, fontWeight: "600", letterSpacing: 0.4, color: colors.faint }}>
                {t("browser.dirStats").toUpperCase()}
              </Text>
              {stats()?.source === "meta_query" ? (
                <Badge label={t("buckets.metaQueryOn")} tone="info" />
              ) : null}
            </View>
            <Button
              size="xs"
              variant="ghost"
              icon="refresh"
              label={
                loading()
                  ? t("browser.counting")
                  : stats()
                    ? t("browser.recalcDirStats")
                    : t("browser.calcDirStats")
              }
              disabled={loading()}
              onPress={() => void loadDirectoryStats(props.targetPrefix)}
            />
          </View>

          {loading() ? (
            <View
              class="rounded-(--radius) border border-line bg-inset px-3 py-3"
              style={{ borderRadius: radius.inset }}
            >
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("browser.counting")}</Text>
            </View>
          ) : stats() ? (
            <View
              class="rounded-(--radius) border border-line bg-inset px-3 py-2.5"
              style={{ gap: 8, borderRadius: radius.inset }}
            >
              <MetaRow label={t("browser.currentDir")} value={stats()!.prefix || "/"} mono />
              <MetaRow
                label={t("inspector.totalObjects")}
                value={`${stats()!.object_count}${stats()!.truncated ? "+" : ""}`}
                tabular
              />
              <MetaRow
                label={t("inspector.totalSubdirs")}
                value={String(stats()!.subdir_count)}
                tabular
              />
              <MetaRow
                label={t("inspector.totalSize")}
                value={formatBytes(stats()!.total_bytes)}
                tabular
              />
              {stats()!.truncated ? (
                <Text style={{ fontSize: 11, color: colors.warn }}>
                  {t("inspector.dirStatsTruncated")}
                </Text>
              ) : null}

              {stats()!.by_storage_class.length > 0 ? (
                <View style={{ gap: 4, paddingTop: 4 }} class="border-t border-line">
                  <Text style={{ fontSize: 11, fontWeight: "600", color: colors.muted }}>
                    {t("inspector.storageBreakdown")}
                  </Text>
                  <View class="flex-row items-center justify-between">
                    <Text style={{ flex: 1, fontSize: 10, color: colors.faint }}>
                      {t("browser.colStorageClass")}
                    </Text>
                    <Text style={{ width: 48, fontSize: 10, color: colors.faint, textAlign: "right" }}>
                      {t("inspector.colCount")}
                    </Text>
                    <Text style={{ width: 72, fontSize: 10, color: colors.faint, textAlign: "right" }}>
                      {t("browser.colSize")}
                    </Text>
                  </View>
                  <Each of={stats()!.by_storage_class} key={(sc) => sc.storage_class}>
                    {(sc) => (
                      <View class="flex-row items-center justify-between">
                        <Text style={{ flex: 1, fontSize: 11, color: colors.text, numberOfLines: 1 }}>
                          {formatStorageClassLabel(sc().storage_class, settings().locale)}
                        </Text>
                        <Text
                          style={{
                            width: 48,
                            fontSize: 11,
                            color: colors.muted,
                            textAlign: "right",
                            fontVariant: ["tabular-nums"],
                          }}
                        >
                          {String(sc().object_count)}
                        </Text>
                        <Text
                          style={{
                            width: 72,
                            fontSize: 11,
                            color: colors.text,
                            textAlign: "right",
                            fontVariant: ["tabular-nums"],
                          }}
                        >
                          {stats()!.source === "meta_query" && sc().total_bytes === 0 && sc().object_count > 0
                            ? "—"
                            : formatBytes(sc().total_bytes)}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              ) : null}
            </View>
          ) : (
            <View
              class="rounded-(--radius) border border-line bg-inset px-3 py-3"
              style={{ gap: 8, borderRadius: radius.inset }}
            >
              <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>
                {t("browser.notCounted")}
              </Text>
              <Text style={{ fontSize: 11, color: colors.faint }}>
                {t("inspector.dirStatsHint")}
              </Text>
              <Button
                variant="secondary"
                size="sm"
                icon="refresh"
                label={t("browser.calcDirStats")}
                onPress={() => void loadDirectoryStats(props.targetPrefix)}
              />
            </View>
          )}
        </View>

        {!props.isSelectedFolder ? (
          <Text style={{ fontSize: 11, color: colors.faint }}>{t("inspector.noSelection")}</Text>
        ) : null}
      </View>
    </Scroll>
  );
}

function MetaRow(props: { label: string; value: string; mono?: boolean; tabular?: boolean }) {
  return (
    <View class="flex-row items-center gap-2">
      <Text style={{ width: 76, fontSize: 11, color: colors.muted }}>{props.label}</Text>
      <Text
        style={{
          flex: 1,
          fontSize: 11,
          color: colors.text,
          fontFamily: props.mono ? "monospace" : undefined,
          fontVariant: props.tabular ? ["tabular-nums"] : undefined,
          numberOfLines: 1,
        }}
      >
        {props.value}
      </Text>
    </View>
  );
}
