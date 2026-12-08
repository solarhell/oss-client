import { Clipboard, Image, Scroll, signal, Text, View } from "nsh";
import { Menu } from "nsh/desktop";
import { t } from "nsh/i18n";
import {
  formatAclInfo,
  formatBytes,
  formatObjectAclInfo,
  formatRedundancyLabel,
  formatRegionLabel,
  formatStorageClassLabel,
  formatTimestamp,
  nativeApi,
  type ObjectItem,
} from "../../services/native";
import { activeAccount, isReadOnlyAccount } from "../../stores/accounts";
import {
  activeBucket,
  activeBucketInfo,
  activeBucketSummary,
  bucketDetails,
  currentBucketPref,
  currentScopedRootPrefix,
  showBucketSettingsModal,
} from "../../stores/buckets";
import {
  breadcrumbs,
  cancelFullIndex,
  clearAllFilters,
  clearSelection,
  copyObjectLinks,
  currentDirSummary,
  deleteObjectKeys,
  dirStatsKey,
  dirStatsLoading,
  dirStatsMap,
  exportObjectUrls,
  extOf,
  filterAcl,
  filterExt,
  filteredObjects,
  goUpPrefix,
  hasActiveFilters,
  hasMore,
  isIndexing,
  loadCurrentPageObjectAcls,
  loadDirectoryStats,
  loadingObjects,
  loadObjects,
  maxSizeMb,
  minSizeKb,
  modifiedAfter,
  modifiedBefore,
  modifiedRange,
  type ModifiedRangePreset,
  navigatePrefix,
  objectAclMap,
  prefix,
  restoreArchiveObject,
  searchQuery,
  selectedKeys,
  selectObjectKey,
  sortState,
  startFullIndex,
} from "../../stores/browser";
import { resetSyncDialog } from "../../stores/sync";
import {
  enqueueBatchDownload,
  enqueueUploadPaths,
  pasteClipboardToUpload,
} from "../../stores/transfers";
import { settings, showAccountsModal, showSyncModal, updateSettings } from "../../stores/settings";
import { alpha, colors, finish, focusRing, hovered, radius } from "../../theme";
import {
  Badge,
  Breadcrumb,
  Button,
  DataTable,
  EmptyState,
  Field,
  fileIconForKey,
  Icon,
  IconButton,
  Input,
  Popover,
  SearchInput,
  Segmented,
  Select,
  Slider,
  toast,
} from "../../ui";
import {
  DeleteObjectsDialog,
  NewFolderDialog,
  RenameMoveDialog,
  UploadConfirmDialog,
  UrlFetchDialog,
} from "./BrowserDialogs";

export function BucketBrowser() {
  const dragOver = signal(false);
  const filterOpen = signal(false);
  const showNewFolder = signal(false);
  const showUrlFetch = signal(false);
  const renameTarget = signal<string | null>(null);
  const deleteConfirmKeys = signal<string[] | null>(null);
  const uploadConfirmPaths = signal<string[] | null>(null);

  const triggerUploadPaths = (paths: string[]) => {
    if (paths.length === 0 || isReadOnlyAccount()) return;
    if (settings().upload_no_ask) {
      enqueueUploadPaths(paths);
    } else {
      uploadConfirmPaths.set(paths);
    }
  };

  const handlePickFiles = async () => {
    const res = await nativeApi.pickFiles(true, t("browser.uploadFiles"));
    if (res && res.length > 0) triggerUploadPaths(res);
  };

  const handlePickFolders = async () => {
    const res = await nativeApi.pickFolders(true, t("browser.uploadFolder"));
    if (res && res.length > 0) triggerUploadPaths(res);
  };

  const requestDeleteKeys = (keys: string[]) => {
    if (keys.length === 0 || isReadOnlyAccount()) return;
    if (settings().delete_no_ask) {
      void deleteObjectKeys(keys);
    } else {
      deleteConfirmKeys.set(keys);
    }
  };

  const handleOpenItem = (item: ObjectItem) => {
    if (item.is_dir) {
      void navigatePrefix(item.key);
    } else {
      selectObjectKey(item.key, false);
    }
  };

  const openItemContextMenu = async (item: ObjectItem, at: { x: number; y: number }) => {
    selectObjectKey(item.key, false);
    const hideDelete = settings().hidden_del_btn || isReadOnlyAccount();
    const ro = isReadOnlyAccount();
    const isArchived = (item.storage_class ?? "").toLowerCase().includes("archive");
    await Menu.popup(
      [
        item.is_dir
          ? { label: t("app.open"), onSelect: () => void navigatePrefix(item.key) }
          : {
              label: t("app.download"),
              onSelect: () =>
                enqueueBatchDownload([{ key: item.key, name: item.name, size: item.size }]),
            },
        item.is_dir && {
          label: t("browser.calcDirStats"),
          onSelect: () => void loadDirectoryStats(item.key),
        },
        item.is_dir && {
          label: t("browser.copyPath"),
          onSelect: () => {
            const uri = `oss://${activeBucket() ?? ""}/${item.key}`;
            Clipboard.writeText(uri);
            toast.success(t("app.copied"), uri);
          },
        },
        !item.is_dir && {
          label: t("browser.copyUrl"),
          onSelect: () => void copyObjectLinks([item.key], "url", false),
        },
        !item.is_dir && {
          label: t("browser.copyMarkdown"),
          onSelect: () => void copyObjectLinks([item.key], "markdown", false),
        },
        !item.is_dir && {
          label: t("inspector.generateCopy"),
          onSelect: () => void copyObjectLinks([item.key], "url", true),
        },
        !ro &&
          isArchived && {
            label: t("browser.restoreArchive"),
            onSelect: () => void restoreArchiveObject(item.key, 2),
          },
        !ro && { type: "separator" },
        !ro && {
          label: `${t("app.rename")} / ${t("app.move")}`,
          onSelect: () => renameTarget.set(item.key),
        },
        !hideDelete && { type: "separator" as const },
        !hideDelete && {
          label: t("app.delete"),
          destructive: true,
          onSelect: () => requestDeleteKeys([item.key]),
        },
      ],
      at,
    );
  };

  const folderStatsFor = (folderKey: string) => {
    const acc = activeAccount();
    const bkt = activeBucket();
    if (!acc || !bkt) return { stats: undefined, loading: false };
    const k = dirStatsKey(acc.uuid, bkt, folderKey);
    return { stats: dirStatsMap()[k], loading: !!dirStatsLoading()[k] };
  };

  const tableRows = () =>
    filteredObjects().map((item) => {
      const fStat = item.is_dir ? folderStatsFor(item.key) : null;
      const dirSizeText = fStat?.loading
        ? t("browser.counting")
        : fStat?.stats
          ? `${formatBytes(fStat.stats.total_bytes)} (${fStat.stats.object_count}${fStat.stats.truncated ? "+" : ""})`
          : t("browser.notCounted");
      return {
        id: item.key,
        name: item.is_dir ? `${item.name}/` : item.name,
        size: item.is_dir ? dirSizeText : formatBytes(item.size),
        kind: item.is_dir ? "Folder" : extOf(item).toUpperCase(),
        storageClass: item.is_dir
          ? "—"
          : formatStorageClassLabel(item.storage_class, settings().locale),
        acl: item.is_dir
          ? "—"
          : (formatObjectAclInfo(objectAclMap()[item.key], activeBucketInfo()?.acl, settings().locale)?.label ?? "—"),
        modified: item.is_dir ? "—" : formatTimestamp(item.last_modified_ms, item.last_modified),
        _raw: item,
      };
    });

  return (
    <View
      class="flex-1 bg-background"
      onFileDragEnter={() => dragOver.set(true)}
      onFileDragLeave={() => dragOver.set(false)}
      onFileDrop={(e) => {
        dragOver.set(false);
        const uris = e.uris ?? [];
        if (uris.length > 0) triggerUploadPaths(uris);
      }}
    >
      {/* Aliyun OSS Console–benchmarked Bucket Context Header Strip */}
      {activeBucket() ? (() => {
        const info = activeBucketInfo();
        const sum = activeBucketSummary();
        const regionRaw = info?.location ?? sum?.region ?? sum?.location;
        const acl = formatAclInfo(info?.acl, settings().locale);
        const storageClass = formatStorageClassLabel(info?.storage_class ?? sum?.storage_class, settings().locale);
        const redundancy = formatRedundancyLabel(info?.data_redundancy_type, settings().locale);
        const versioningOn = info?.versioning?.toLowerCase() === "enabled";
        const metaQueryOn = bucketDetails()?.meta_query?.state?.toLowerCase() === "running";
        const refCfg = bucketDetails()?.referer;
        const refererActive = !!refCfg && (refCfg.referer_list.length > 0 || !refCfg.allow_empty_referer);
        const stat = bucketDetails()?.stat;
        const customDomain = currentBucketPref().custom_domain;
        return (
          <View
            class="flex-row items-center justify-between gap-3 border-b border-line bg-inset px-3"
            style={{ height: 36 }}
          >
            <View class="flex-row items-center gap-2" style={{ flex: 1, minWidth: 0 }}>
              <Icon name="bucket" size={14} tint={colors.accent} />
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text, numberOfLines: 1 }}>
                {activeBucket()!}
              </Text>
              {regionRaw ? (
                <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                  {`/ ${formatRegionLabel(regionRaw, settings().locale)}`}
                </Text>
              ) : null}
              {acl ? <Badge label={acl.label} tone={acl.tone} /> : null}
              {storageClass !== "—" ? <Badge label={storageClass} tone="neutral" /> : null}
              {redundancy !== "—" ? <Badge label={redundancy} tone="neutral" /> : null}
              {versioningOn ? <Badge label={t("buckets.versioning")} tone="info" /> : null}
              {metaQueryOn ? <Badge label={t("buckets.metaQueryOn")} tone="info" /> : null}
              {refererActive ? <Badge label={t("buckets.refererActive")} tone="warn" /> : null}
            </View>
            <View class="flex-row items-center gap-2">
              {stat ? (
                <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                  {`${formatBytes(stat.storage_bytes)} · ${stat.object_count} ${t("buckets.objects")}`}
                </Text>
              ) : null}
              {customDomain ? (
                <Button
                  size="xs"
                  variant="ghost"
                  icon="copy"
                  label={customDomain.replace(/^https?:\/\//, "")}
                  onPress={() => {
                    Clipboard.writeText(customDomain);
                    toast.success(t("app.copied"), customDomain);
                  }}
                />
              ) : null}
              <Button
                size="xs"
                variant="secondary"
                icon="settings"
                label={t("buckets.settings")}
                onPress={() => showBucketSettingsModal.set(true)}
              />
            </View>
          </View>
        );
      })() : null}

      {/* Action & Filter Toolbar (40px fixed) */}
      <View
        class="flex-row items-center justify-between gap-2 border-b border-line bg-card px-3"
        style={{ height: 40 }}
      >
        <View class="flex-row items-center gap-1.5" style={{ flex: 1, minWidth: 0 }}>
          <SearchInput
            value={searchQuery()}
            onChangeText={searchQuery.set}
            placeholder={t("browser.searchPlaceholder")}
            style={{ width: 220 }}
          />

          <Popover
            open={filterOpen()}
            onOpenChange={filterOpen.set}
            width={316}
            trigger={
              <IconButton
                icon="filter"
                ariaLabel={t("browser.filter")}
                variant="secondary"
                selected={hasActiveFilters() || filterOpen()}
              />
            }
          >
            <View style={{ gap: 10 }}>
              <Field label={t("browser.filterCategory")}>
                <Select
                  items={[
                    { value: "all", title: t("browser.catAll") },
                    { value: "image", title: t("browser.catImage") },
                    { value: "doc", title: t("browser.catDoc") },
                    { value: "archive", title: t("browser.catArchive") },
                    { value: "video", title: t("browser.catVideo") },
                  ]}
                  value={filterExt()}
                  onChange={(v) =>
                    filterExt.set((v as "all" | "image" | "doc" | "archive" | "video") ?? "all")
                  }
                />
              </Field>
              <Field label={t("browser.filterAcl")}>
                <Select
                  items={[
                    { value: "all", title: t("buckets.allAcls") },
                    { value: "private", title: t("buckets.aclPrivate") },
                    { value: "public", title: t("buckets.aclPublicOnly") },
                  ]}
                  value={filterAcl()}
                  onChange={(v) => filterAcl.set((v as "all" | "private" | "public") ?? "all")}
                />
                {settings().auto_fetch_object_acl === false ? (
                  <Button
                    size="xs"
                    variant="secondary"
                    label={t("browser.loadPageAcls")}
                    onPress={() => void loadCurrentPageObjectAcls()}
                  />
                ) : null}
              </Field>
              <Field label={t("browser.modifiedTime")}>
                <Select
                  items={[
                    { value: "all", title: t("browser.timeAll") },
                    { value: "24h", title: t("browser.time24h") },
                    { value: "7d", title: t("browser.time7d") },
                    { value: "30d", title: t("browser.time30d") },
                    { value: "custom", title: t("browser.timeCustom") },
                  ]}
                  value={modifiedRange()}
                  onChange={(v) => modifiedRange.set((v as ModifiedRangePreset) ?? "all")}
                />
              </Field>
              {modifiedRange() === "custom" ? (
                <View class="flex-row gap-2">
                  <Field label={t("browser.dateFrom")} style={{ flex: 1 }}>
                    <Input
                      value={modifiedAfter()}
                      onChangeText={modifiedAfter.set}
                      mono
                      placeholder="2026-01-01"
                    />
                  </Field>
                  <Field label={t("browser.dateTo")} style={{ flex: 1 }}>
                    <Input
                      value={modifiedBefore()}
                      onChangeText={modifiedBefore.set}
                      mono
                      placeholder="2026-12-31"
                    />
                  </Field>
                </View>
              ) : null}
              <Field label={t("browser.minSize", { kb: minSizeKb() })}>
                <Slider
                  value={minSizeKb()}
                  min={0}
                  max={10240}
                  step={64}
                  onChange={(v) => minSizeKb.set(typeof v === "number" ? v : v[0])}
                />
              </Field>
              <Field label={t("browser.maxSize")}>
                <Input
                  value={maxSizeMb() > 0 ? String(maxSizeMb()) : ""}
                  onChangeText={(v) => maxSizeMb.set(Number(v) || 0)}
                  mono
                  placeholder="0"
                />
              </Field>
              <View class="flex-row justify-end">
                <Button
                  size="xs"
                  variant="ghost"
                  label={t("app.clear")}
                  onPress={clearAllFilters}
                />
              </View>
            </View>
          </Popover>

          <Segmented
            options={[
              { id: "table", label: t("browser.viewTable"), icon: "table" },
              { id: "grid", label: t("browser.viewGrid"), icon: "grid" },
            ]}
            value={settings().show_type}
            onChange={(id) => updateSettings({ show_type: id as "table" | "grid" })}
          />

          <IconButton
            icon={isIndexing() ? "close" : "layers"}
            ariaLabel={isIndexing() ? t("browser.cancelIndex") : t("browser.loadAllIndex")}
            tooltip={isIndexing() ? t("browser.cancelIndex") : t("browser.loadAllIndex")}
            variant="secondary"
            selected={isIndexing()}
            onPress={() => (isIndexing() ? cancelFullIndex() : void startFullIndex())}
          />

          <IconButton
            icon="folder-plus"
            ariaLabel={t("browser.newFolder")}
            variant="secondary"
            disabled={!activeBucket() || isReadOnlyAccount()}
            onPress={() => showNewFolder.set(true)}
          />

          <IconButton
            icon="sync"
            ariaLabel={t("browser.syncFolder")}
            variant="secondary"
            disabled={!activeBucket() || isReadOnlyAccount()}
            onPress={() => {
              resetSyncDialog();
              showSyncModal.set(true);
            }}
          />

          <IconButton
            icon="refresh"
            ariaLabel={t("app.refresh")}
            variant="secondary"
            disabled={!activeBucket()}
            onPress={() => void loadObjects(true)}
          />

          <Button
            variant="primary"
            size="sm"
            icon="upload"
            label={t("app.upload")}
            disabled={!activeBucket() || isReadOnlyAccount()}
            onPress={() =>
              void Menu.popup([
                { label: t("browser.uploadFiles"), onSelect: () => void handlePickFiles() },
                { label: t("browser.uploadFolder"), onSelect: () => void handlePickFolders() },
                { label: t("browser.pasteUpload"), shortcut: "mod+v", onSelect: () => void pasteClipboardToUpload() },
                { label: t("browser.fetchUrl"), onSelect: () => showUrlFetch.set(true) },
              ])
            }
          />
        </View>
      </View>

      {/* Dedicated Current Directory Breadcrumb & Live Stats Bar (36px fixed) */}
      {activeBucket() ? (() => {
        const sum = currentDirSummary();
        const curStat = folderStatsFor(prefix());
        const levelSummary = `${t("browser.dirLevelSummary", {
          folders: sum.folderCount,
          files: sum.fileCount,
        })}${sum.totalBytes > 0 ? ` · ${formatBytes(sum.totalBytes)}` : ""}${sum.truncated ? "+" : ""}`;
        return (
          <View
            class="flex-row items-center justify-between gap-2 border-b border-line bg-inset px-3"
            style={{ height: 36 }}
          >
            <View class="flex-row items-center gap-1.5" style={{ flex: 1, minWidth: 0 }}>
              {prefix() && prefix() !== currentScopedRootPrefix() ? (
                <IconButton
                  icon="arrow-up"
                  ariaLabel="Up"
                  size={22}
                  iconSize={12}
                  onPress={() => void goUpPrefix()}
                />
              ) : null}
              <Icon name={prefix() ? "folder-open" : "folder"} size={13} tint={colors.accent} />
              <Breadcrumb segments={breadcrumbs()} onNavigate={(p) => void navigatePrefix(p)} />
              {currentScopedRootPrefix() ? (
                <Badge label={currentScopedRootPrefix()} tone="info" mono />
              ) : null}
              <IconButton
                icon="copy"
                ariaLabel={t("browser.copyPath")}
                size={22}
                iconSize={11}
                onPress={() => {
                  const uri = `oss://${activeBucket()}/${prefix()}`;
                  Clipboard.writeText(uri);
                  toast.success(t("app.copied"), uri);
                }}
              />
            </View>
            <View class="flex-row items-center gap-2" style={{ flexShrink: 0 }}>
              <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                {levelSummary}
              </Text>
              {curStat.stats ? (
                <View class="flex-row items-center gap-1">
                  <Badge
                    label={`${curStat.stats.object_count}${curStat.stats.truncated ? "+" : ""} · ${formatBytes(curStat.stats.total_bytes)}`}
                    tone="info"
                  />
                  <IconButton
                    icon="refresh"
                    ariaLabel={t("browser.recalcDirStats")}
                    size={20}
                    iconSize={11}
                    disabled={curStat.loading}
                    onPress={() => void loadDirectoryStats(prefix())}
                  />
                </View>
              ) : (
                <Button
                  testID="calc-current-dir-stats"
                  size="xs"
                  variant="ghost"
                  label={curStat.loading ? t("browser.counting") : t("browser.dirStats")}
                  disabled={curStat.loading}
                  onPress={() => void loadDirectoryStats(prefix())}
                />
              )}
            </View>
          </View>
        );
      })() : null}

      {/* Multi-selection sticky Batch Action Strip */}
      {selectedKeys().length > 0 ? (
        <View
          class="flex-row items-center justify-between border-b border-line bg-brand-tint px-3"
          style={{ height: 36 }}
        >
          <View class="flex-row items-center gap-2">
            <Badge label={t("browser.selectedCount", { count: selectedKeys().length })} tone="accent" />
            <Button size="xs" variant="ghost" label={t("app.clear")} onPress={clearSelection} />
          </View>
          <View class="flex-row items-center gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              icon="download"
              label={t("app.download")}
              onPress={() => {
                const keys = selectedKeys();
                const map = new Map(filteredObjects().map((o) => [o.key, o]));
                const files = keys
                  .map((k) => map.get(k))
                  .filter((o): o is ObjectItem => !!o && !o.is_dir);
                enqueueBatchDownload(files.map((f) => ({ key: f.key, name: f.name, size: f.size })));
              }}
            />
            <Button
              size="xs"
              variant="secondary"
              icon="copy"
              label={t("browser.copyUrl")}
              onPress={() => void copyObjectLinks(selectedKeys(), "url", false)}
            />
            <Button
              size="xs"
              variant="secondary"
              icon="markdown"
              label={t("browser.copyMarkdown")}
              onPress={() => void copyObjectLinks(selectedKeys(), "markdown", false)}
            />
            <Button
              size="xs"
              variant="secondary"
              icon="external"
              label={t("browser.exportUrls")}
              onPress={() => void exportObjectUrls(selectedKeys())}
            />
            {selectedKeys().length === 1 && !isReadOnlyAccount() ? (
              <Button
                size="xs"
                variant="secondary"
                icon="rename"
                label={t("app.rename")}
                onPress={() => renameTarget.set(selectedKeys()[0])}
              />
            ) : null}
            {!settings().hidden_del_btn && !isReadOnlyAccount() ? (
              <Button
                size="xs"
                variant="danger"
                icon="trash"
                label={t("app.delete")}
                onPress={() => requestDeleteKeys(selectedKeys())}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Main Content Surface */}
      <View class="flex-1" style={{ position: "relative" }}>
        {!activeAccount() ? (
          <EmptyState
            icon="cloud"
            title={t("accounts.empty")}
            hint={t("accounts.emptyHint")}
            actionLabel={t("accounts.add")}
            onAction={() => showAccountsModal.set(true)}
          />
        ) : !activeBucket() ? (
          <EmptyState icon="bucket" title={t("buckets.empty")} />
        ) : settings().show_type === "table" ? (
          <DataTable
            columns={[
              { key: "name", title: t("browser.colName"), width: 290, sortable: true },
              { key: "size", title: t("browser.colSize"), width: 132, align: "end", sortable: true },
              { key: "kind", title: t("browser.colType"), width: 78, sortable: true },
              { key: "storageClass", title: t("browser.colStorageClass"), width: 98, sortable: true },
              { key: "acl", title: t("browser.colAcl"), width: 112 },
              { key: "modified", title: t("browser.colModified"), width: 152, align: "end", sortable: true },
            ]}
            data={tableRows()}
            sort={sortState()}
            hasMore={hasMore()}
            loading={loadingObjects()}
            onSortChange={(e) => sortState.set(e.sort)}
            onLoadMore={() => void loadObjects(false)}
            onRowPress={(e) => {
              const row = tableRows()[e.row];
              if (row) {
                const mod = e.shift || e.platform || e.control;
                selectObjectKey(row._raw.key, mod);
              }
            }}
            onDoublePress={(e) => {
              if (e.target.row != null) {
                const row = tableRows()[e.target.row];
                if (row) handleOpenItem(row._raw);
              }
            }}
            onRowActivate={(e) => {
              const row = tableRows()[e.row];
              if (row) handleOpenItem(row._raw);
            }}
            onContextMenu={(e) => {
              if (e.row != null) {
                const row = tableRows()[e.row];
                if (row) void openItemContextMenu(row._raw, { x: e.x, y: e.y });
              }
            }}
            renderCell={(cell) => {
              const item = filteredObjects()[cell.row];
              if (!item) return <View />;
              if (cell.key === "name") {
                return (
                  <View class="flex-row items-center gap-2" style={{ flex: 1, minWidth: 0 }}>
                    <Icon
                      name={fileIconForKey(item.key, item.is_dir)}
                      size={15}
                      tint={item.is_dir ? colors.accent : colors.muted}
                    />
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: item.is_dir ? "500" : "400",
                        color: colors.text,
                        numberOfLines: 1,
                        flex: 1,
                      }}
                    >
                      {cell.text}
                    </Text>
                  </View>
                );
              }
              if (cell.key === "size" && item.is_dir) {
                const st = folderStatsFor(item.key);
                return (
                  <View class="flex-row items-center justify-end gap-1" style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 12,
                        color: st.stats ? colors.muted : colors.faint,
                        fontVariant: ["tabular-nums"],
                        numberOfLines: 1,
                      }}
                    >
                      {cell.text}
                    </Text>
                    <IconButton
                      icon="refresh"
                      ariaLabel={`${t("browser.calcDirStats")} ${item.name}`}
                      size={20}
                      iconSize={11}
                      disabled={st.loading}
                      onPress={() => void loadDirectoryStats(item.key)}
                    />
                  </View>
                );
              }
              if (cell.key === "acl") {
                const aclInfo = item.is_dir
                  ? null
                  : formatObjectAclInfo(
                      objectAclMap()[item.key],
                      activeBucketInfo()?.acl,
                      settings().locale,
                    );
                return aclInfo ? (
                  <View class="flex-row items-center">
                    <Badge label={aclInfo.label} tone={aclInfo.tone} />
                  </View>
                ) : (
                  <Text style={{ fontSize: 12, color: colors.faint }}>—</Text>
                );
              }
              return (
                <Text
                  style={{
                    fontSize: 12,
                    color: cell.key === "kind" ? colors.faint : colors.muted,
                    fontVariant: ["tabular-nums"],
                    textAlign: cell.key === "size" || cell.key === "modified" ? "right" : "left",
                    numberOfLines: 1,
                  }}
                >
                  {cell.text}
                </Text>
              );
            }}
            empty={
              <EmptyState
                icon="folder-open"
                title={t("browser.emptyDir")}
                hint={t("browser.emptyDirHint")}
                actionLabel={isReadOnlyAccount() ? undefined : t("browser.uploadFiles")}
                onAction={isReadOnlyAccount() ? undefined : () => void handlePickFiles()}
                secondaryLabel={isReadOnlyAccount() ? undefined : t("browser.pasteUpload")}
                onSecondary={isReadOnlyAccount() ? undefined : () => void pasteClipboardToUpload()}
              />
            }
          />
        ) : (
          <ObjectGridView
            items={filteredObjects()}
            onSelect={(it, multi) => selectObjectKey(it.key, multi)}
            onOpen={handleOpenItem}
            onContext={(it, pos) => void openItemContextMenu(it, pos)}
            onPickUpload={() => void handlePickFiles()}
          />
        )}

        {/* Load more banner at bottom of list when paginated */}
        {hasMore() && activeBucket() && !isIndexing() ? (
          <View class="flex-row items-center justify-between border-t border-line bg-inset px-3 py-1.5">
            <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
              {`${filteredObjects().length} items loaded`}
            </Text>
            <Button size="xs" variant="secondary" label={t("browser.loadMore")} onPress={() => void loadObjects(false)} />
          </View>
        ) : null}

        {/* Finder Drag & Drop Veil */}
        {dragOver() ? (
          <View
            class="items-center justify-center p-6"
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: alpha(colors.background, 0.82),
              pointerEvents: "none",
            }}
          >
            <View
              class="flex-1 w-full items-center justify-center rounded-(--radius-card) border-2 border-brand bg-brand-tint"
              style={{ borderRadius: radius.card, borderStyle: "dashed", gap: 8 }}
            >
              <Icon name="upload" size={28} tint={colors.accent} />
              <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                {t("browser.dropHere", { prefix: `/${prefix()}` })}
              </Text>
            </View>
          </View>
        ) : null}
      </View>

      <NewFolderDialog open={showNewFolder()} onClose={() => showNewFolder.set(false)} />
      <UrlFetchDialog open={showUrlFetch()} onClose={() => showUrlFetch.set(false)} />
      <RenameMoveDialog srcKey={renameTarget()} onClose={() => renameTarget.set(null)} />
      <DeleteObjectsDialog keys={deleteConfirmKeys()} onClose={() => deleteConfirmKeys.set(null)} />
      <UploadConfirmDialog
        pendingPaths={uploadConfirmPaths()}
        onConfirm={(paths) => enqueueUploadPaths(paths)}
        onClose={() => uploadConfirmPaths.set(null)}
      />
    </View>
  );
}

function ObjectGridView(props: {
  items: ObjectItem[];
  onSelect: (it: ObjectItem, multi: boolean) => void;
  onOpen: (it: ObjectItem) => void;
  onContext: (it: ObjectItem, pos: { x: number; y: number }) => void;
  onPickUpload: () => void;
}) {
  if (props.items.length === 0) {
    return (
      <EmptyState
        icon="folder-open"
        title={t("browser.emptyDir")}
        hint={t("browser.emptyDirHint")}
        actionLabel={t("browser.uploadFiles")}
        onAction={props.onPickUpload}
      />
    );
  }
  const acc = activeAccount();
  const bkt = activeBucket();
  const pref = currentBucketPref();

  return (
    <Scroll style={{ flex: 1, padding: 14 }}>
      <View class="flex-row flex-wrap gap-3">
        <Each of={props.items} key={(it) => it.key}>
          {(item) => {
            const isSelected = () => selectedKeys().includes(item().key);
            const isImg = () =>
              !item().is_dir && /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(item().key);
            const thumbUrl = () =>
              isImg() && acc && bkt
                ? nativeApi.presignUrl(acc.uuid, {
                    bucket: bkt,
                    key: item().key,
                    expires_secs: 600,
                    custom_domain: null,
                    image_style: pref.image_style,
                  })
                : null;

            return (
              <View
                role="button"
                onPress={(e) => {
                  const cur = item();
                  if (e.clickCount >= 2) {
                    props.onOpen(cur);
                    return;
                  }
                  const multi = e.modifiers?.shift || e.modifiers?.platform || e.modifiers?.control;
                  props.onSelect(cur, !!multi);
                }}
                onContextMenu={(e) => props.onContext(item(), e.pagePosition)}
                class="rounded-(--radius) border p-2.5 cursor-pointer"
                style={{
                  width: 156,
                  gap: 8,
                  borderRadius: radius.inset,
                  borderColor: isSelected() ? colors.accent : colors.line,
                  backgroundColor: isSelected() ? alpha(colors.accent, 0.08) : colors.surface,
                  ...finish.card,
                }}
                hoverStyle={hovered()}
                focusVisibleStyle={focusRing()}
              >
                <View
                  class="items-center justify-center overflow-hidden rounded-[6px] bg-inset"
                  style={{ height: 92 }}
                >
                  {thumbUrl() ? (
                    <Image
                      src={thumbUrl()!}
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : (
                    <Icon
                      name={fileIconForKey(item().key, item().is_dir)}
                      size={28}
                      tint={item().is_dir ? colors.accent : colors.muted}
                    />
                  )}
                </View>
                <View style={{ gap: 2 }}>
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                    {item().is_dir ? `${item().name}/` : item().name}
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                    {item().is_dir
                      ? (() => {
                          const st = acc && bkt ? dirStatsMap()[dirStatsKey(acc.uuid, bkt, item().key)] : undefined;
                          return st
                            ? `${formatBytes(st.total_bytes)} · ${st.object_count}${st.truncated ? "+" : ""}`
                            : t("browser.notCounted");
                        })()
                      : formatBytes(item().size)}
                  </Text>
                </View>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}
