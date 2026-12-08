import { Scroll, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  formatAclInfo,
  formatBytes,
  formatRedundancyLabel,
  formatRegionLabel,
  formatRegionShort,
  formatStorageClassLabel,
  normalizeRegionCode,
  providerBadgeShort,
} from "../../services/native";
import { activeAccount, isReadOnlyAccount } from "../../stores/accounts";
import {
  activeBucket,
  activeBucketInfo,
  activeBucketSummary,
  bucketDetails,
  bucketInfoMap,
  buckets,
  loadingBuckets,
  refreshBuckets,
  selectBucket,
  showBucketSettingsModal,
} from "../../stores/buckets";
import { loadObjects, prefix } from "../../stores/browser";
import { activePage, settings, showAccountsModal } from "../../stores/settings";
import { colors, focusRing, hovered, radius } from "../../theme";
import { Badge, Button, Icon, IconButton, SearchInput, Segmented, Select } from "../../ui";
import { BucketSettingsDialog, DeleteBucketDialog } from "./BucketModals";

export function BucketSidebar() {
  const bucketFilter = signal("");
  const regionFilter = signal("all");
  const aclFilter = signal<"all" | "private" | "public">("all");
  const deleteTarget = signal<string | null>(null);

  const distinctRegions = () => {
    const counts = new Map<string, number>();
    for (const b of buckets()) {
      const info = bucketInfoMap()[b.name];
      const code = normalizeRegionCode(info?.location ?? b.region ?? b.location);
      if (code) {
        counts.set(code, (counts.get(code) ?? 0) + 1);
      }
    }
    return [...counts.entries()].map(([code, count]) => ({ code, count }));
  };

  const hasAclData = () => Object.values(bucketInfoMap()).some((info) => Boolean(info?.acl));

  const bucketStatsSummary = () => {
    const reg = regionFilter();
    const all = buckets();
    const scoped =
      reg === "all"
        ? all
        : all.filter((b) => {
            const info = bucketInfoMap()[b.name];
            return normalizeRegionCode(info?.location ?? b.region ?? b.location) === reg;
          });
    let privateCount = 0;
    let publicCount = 0;
    for (const b of scoped) {
      const parsed = formatAclInfo(bucketInfoMap()[b.name]?.acl, settings().locale);
      if (!parsed) continue;
      if (parsed.isPublic) publicCount += 1;
      else privateCount += 1;
    }
    return {
      total: all.length,
      scopedTotal: scoped.length,
      privateCount,
      publicCount,
    };
  };

  const visibleBuckets = () => {
    const q = bucketFilter().trim().toLowerCase();
    const reg = regionFilter();
    const aclF = aclFilter();
    return buckets().filter((b) => {
      if (q && !b.name.toLowerCase().includes(q)) return false;
      const info = bucketInfoMap()[b.name];
      if (reg !== "all") {
        const code = normalizeRegionCode(info?.location ?? b.region ?? b.location);
        if (code !== reg) return false;
      }
      if (aclF !== "all") {
        const parsed = formatAclInfo(info?.acl, settings().locale);
        if (!parsed) return false;
        if (aclF === "private" && parsed.isPublic) return false;
        if (aclF === "public" && !parsed.isPublic) return false;
      }
      return true;
    });
  };

  return (
    <View
      class="flex-1 border-r border-sidebar-border bg-sidebar"
      style={{ paddingTop: 6, paddingBottom: 10 }}
    >
      {/* Account switcher header aligned to 12px outer margin */}
      <View style={{ paddingHorizontal: 12, gap: 8, paddingBottom: 10 }}>
        <View
          role="button"
          onPress={() => showAccountsModal.set(true)}
          class="flex-row items-center justify-between gap-2 rounded-(--radius-control) border border-border bg-card px-2.5 cursor-pointer"
          style={{ height: 36, borderRadius: radius.control }}
          hoverStyle={hovered()}
          focusVisibleStyle={focusRing()}
        >
          <View class="flex-row items-center gap-2" style={{ flex: 1, minWidth: 0 }}>
            {activeAccount() ? (
              <Badge label={providerBadgeShort(activeAccount()!.provider)} tone="accent" mono />
            ) : (
              <Icon name="cloud" size={15} tint={colors.accent} />
            )}
            <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text, numberOfLines: 1, flex: 1 }}>
              {activeAccount()?.name ?? t("accounts.add")}
            </Text>
          </View>
          <Icon name="switch-account" size={14} tint={colors.muted} />
        </View>

        <View class="flex-row items-center gap-1.5">
          <SearchInput
            value={bucketFilter()}
            onChangeText={bucketFilter.set}
            placeholder={t("buckets.title")}
            style={{ flex: 1 }}
          />
          <IconButton
            icon="refresh"
            ariaLabel={t("app.refresh")}
            variant="secondary"
            disabled={!activeAccount() || loadingBuckets()}
            onPress={() => void refreshBuckets()}
          />
        </View>

        {buckets().length > 0 ? (() => {
          const stats = bucketStatsSummary();
          const regions = distinctRegions();
          return (
            <View class="flex-col" style={{ gap: 6 }}>
              <View class="flex-row items-center justify-between gap-1.5">
                <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted, fontVariant: ["tabular-nums"] }}>
                  {t("buckets.totalCount", { count: stats.total })}
                </Text>
                {hasAclData() ? (
                  <View class="flex-row items-center gap-1">
                    <Badge label={`${t("buckets.aclPrivate")} ${stats.privateCount}`} tone="neutral" />
                    <Badge
                      label={`${t("buckets.aclPublicOnly")} ${stats.publicCount}`}
                      tone={stats.publicCount > 0 ? "warn" : "neutral"}
                    />
                  </View>
                ) : null}
              </View>
              {regions.length === 1 ? (
                <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                  {`${formatRegionShort(regions[0].code, settings().locale)} · ${regions[0].count}`}
                </Text>
              ) : regions.length > 1 ? (
                <Select
                  items={[
                    { value: "all", title: `${t("buckets.allRegions")} (${stats.total})` },
                    ...regions.map((r) => ({
                      value: r.code,
                      title: `${formatRegionShort(r.code, settings().locale)} (${r.count})`,
                    })),
                  ]}
                  value={regionFilter()}
                  onChange={(v) => regionFilter.set(v ?? "all")}
                  accessibilityLabel={t("buckets.region")}
                  style={{ height: 26 }}
                />
              ) : null}
              {hasAclData() ? (
                <Segmented
                  options={[
                    { id: "all", label: t("buckets.allAcls"), badge: stats.scopedTotal },
                    { id: "private", label: t("buckets.aclPrivate"), badge: stats.privateCount },
                    { id: "public", label: t("buckets.aclPublicOnly"), badge: stats.publicCount },
                  ]}
                  value={aclFilter()}
                  onChange={(id) => aclFilter.set(id as "all" | "private" | "public")}
                  accessibilityLabel={t("buckets.acl")}
                />
              ) : null}
            </View>
          );
        })() : null}
      </View>

      {/* Scrollable Bucket list sharing exact 12px horizontal alignment spine */}
      <Scroll style={{ flex: 1, paddingHorizontal: 12 }}>
        <View style={{ gap: 2 }}>
          {loadingBuckets() ? (
            <Text style={{ fontSize: 12, color: colors.muted, padding: 8 }}>{t("app.loading")}</Text>
          ) : visibleBuckets().length === 0 ? (
            <Text style={{ fontSize: 12, color: colors.muted, padding: 8 }}>{t("buckets.empty")}</Text>
          ) : (
            <Each of={visibleBuckets()} key={(b) => b.name}>
              {(bkt) => {
                const selected = () => bkt().name === activeBucket();
                const info = () => bucketInfoMap()[bkt().name];
                const rawRegion = () => info()?.location ?? bkt().region ?? bkt().location;
                const acl = () => formatAclInfo(info()?.acl, settings().locale);
                const storageClass = () => info()?.storage_class ?? bkt().storage_class;
                const showStorageBadge = () => {
                  const sc = storageClass();
                  return Boolean(sc && sc.toLowerCase() !== "standard");
                };
                return (
                  <View
                    role="button"
                    onPress={async () => {
                      activePage.set("workspace");
                      prefix.set("");
                      await selectBucket(bkt().name);
                      await loadObjects(true);
                    }}
                    class="group flex-row items-center justify-between gap-2 rounded-(--radius-control) px-2.5 py-1.5 cursor-pointer"
                    style={{
                      minHeight: 42,
                      borderRadius: radius.control,
                      backgroundColor: selected() ? colors.sidebarSelected : "transparent",
                    }}
                    hoverStyle={selected() ? undefined : hovered()}
                    focusVisibleStyle={focusRing()}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                      <View class="flex-row items-center gap-2" style={{ minWidth: 0 }}>
                        <Icon
                          name="bucket"
                          size={14}
                          tint={selected() ? colors.accent : colors.muted}
                        />
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: selected() ? "600" : "400",
                            color: selected() ? colors.text : colors.muted,
                            numberOfLines: 1,
                            flex: 1,
                          }}
                        >
                          {bkt().name}
                        </Text>
                      </View>
                      {rawRegion() || acl() || showStorageBadge() ? (
                        <View class="flex-row items-center gap-1.5" style={{ paddingLeft: 22 }}>
                          {rawRegion() ? (
                            <Text style={{ fontSize: 11, color: colors.faint, numberOfLines: 1 }}>
                              {formatRegionShort(rawRegion(), settings().locale)}
                            </Text>
                          ) : null}
                          {acl() ? <Badge label={acl()!.label} tone={acl()!.tone} /> : null}
                          {showStorageBadge() ? (
                            <Badge label={formatStorageClassLabel(storageClass(), settings().locale)} tone="info" />
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                    {selected() ? (
                      <View class="flex-row items-center gap-0.5">
                        <IconButton
                          icon="settings"
                          ariaLabel={t("buckets.settings")}
                          size={22}
                          iconSize={13}
                          onPress={() => showBucketSettingsModal.set(true)}
                        />
                        {!settings().hidden_del_btn && !isReadOnlyAccount() ? (
                          <IconButton
                            icon="trash"
                            ariaLabel={t("buckets.delete")}
                            size={22}
                            iconSize={13}
                            variant="danger"
                            onPress={() => deleteTarget.set(bkt().name)}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              }}
            </Each>
          )}
        </View>
      </Scroll>

      {/* Active bucket telemetry + bottom Settings anchor */}
      <View
        class="border-t border-sidebar-border pt-2.5"
        style={{ paddingHorizontal: 12, gap: 8, marginTop: 6 }}
      >
        {activeBucket() && (bucketDetails()?.stat || activeBucketInfo() || activeBucketSummary()) ? (
          <View class="rounded-[6px] bg-card/70 px-2.5 py-1.5" style={{ gap: 4 }}>
            {bucketDetails()?.stat ? (
              <View class="flex-row items-center justify-between">
                <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                  {`${bucketDetails()!.stat!.object_count} ${t("buckets.objects")}`}
                </Text>
                <Text style={{ fontSize: 11, fontWeight: "500", color: colors.text, fontVariant: ["tabular-nums"] }}>
                  {formatBytes(bucketDetails()!.stat!.storage_bytes)}
                </Text>
              </View>
            ) : null}
            {(() => {
              const info = activeBucketInfo();
              const sum = activeBucketSummary();
              const reg = info?.location ?? sum?.region ?? sum?.location;
              const acl = formatAclInfo(info?.acl, settings().locale);
              const red = formatRedundancyLabel(info?.data_redundancy_type, settings().locale);
              return reg || acl ? (
                <View class="flex-row items-center justify-between gap-1.5">
                  <Text style={{ fontSize: 11, color: colors.faint, numberOfLines: 1, flex: 1 }}>
                    {reg ? formatRegionLabel(reg, settings().locale) : "—"}
                  </Text>
                  <View class="flex-row items-center gap-1">
                    {acl ? <Badge label={acl.label} tone={acl.tone} /> : null}
                    {red !== "—" ? (
                      <Text style={{ fontSize: 10, color: colors.faint }}>{red}</Text>
                    ) : null}
                  </View>
                </View>
              ) : null;
            })()}
          </View>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          icon="settings"
          label={t("settings.title")}
          selected={activePage() === "settings"}
          style={{ justifyContent: "flex-start" }}
          onPress={() =>
            activePage.set(activePage() === "settings" ? "workspace" : "settings")
          }
        />
      </View>

      <DeleteBucketDialog bucket={deleteTarget()} onClose={() => deleteTarget.set(null)} />
      <BucketSettingsDialog
        open={showBucketSettingsModal()}
        onClose={() => showBucketSettingsModal.set(false)}
      />
    </View>
  );
}
