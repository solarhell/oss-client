import { Clipboard, Scroll, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  bucketStatBreakdown,
  formatAclInfo,
  formatBytes,
  formatRedundancyLabel,
  formatRegionLabel,
  formatStorageClassLabel,
  formatTimestamp,
  type CorsRule,
} from "../../services/native";
import { settings } from "../../stores/settings";
import {
  abortBucketMultipart,
  activeBucket,
  bucketDetails,
  currentBucketPref,
  loadingBucketDetails,
  removeBucket,
  saveBucketCors,
  updateCurrentBucketPref,
} from "../../stores/buckets";
import { alpha, colors, radius } from "../../theme";
import {
  Badge,
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  UnderlineTabs,
  toast,
} from "../../ui";

export function DeleteBucketDialog(props: { bucket: string | null; onClose: () => void }) {
  const typedName = signal("");
  const busy = signal(false);

  const canDelete = () => !!props.bucket && typedName().trim() === props.bucket && !busy();

  const handleConfirm = async () => {
    if (!props.bucket || !canDelete()) return;
    busy.set(true);
    try {
      await removeBucket(props.bucket);
      typedName.set("");
      props.onClose();
    } catch (err) {
      toast.error(t("buckets.delete"), String(err));
    } finally {
      busy.set(false);
    }
  };

  return (
    <Dialog
      open={props.bucket !== null}
      onClose={props.onClose}
      width={440}
      title={t("buckets.confirmDeleteTitle", { name: props.bucket ?? "" })}
      subtitle={t("buckets.confirmDeleteDesc", { name: props.bucket ?? "" })}
      footer={
        <>
          <Button variant="ghost" label={t("app.cancel")} onPress={props.onClose} />
          <Button
            variant="danger"
            disabled={!canDelete()}
            busy={busy()}
            label={t("buckets.delete")}
            onPress={() => void handleConfirm()}
          />
        </>
      }
    >
      <Field label={t("buckets.name")} required>
        <Input
          testID="delete-bucket-input"
          value={typedName()}
          onChangeText={typedName.set}
          mono
          placeholder={props.bucket ?? ""}
          accessibilityLabel={t("buckets.name")}
          autoFocus
        />
      </Field>
    </Dialog>
  );
}

export function BucketSettingsDialog(props: { open: boolean; onClose: () => void }) {
  const tab = signal("domain");
  const customDomain = signal(currentBucketPref().custom_domain ?? "");
  const imageStyle = signal(currentBucketPref().image_style ?? "");

  const corsOrigins = signal("*");
  const corsMethods = signal("GET,HEAD");
  const corsHeaders = signal("*");
  const corsMaxAge = signal("600");

  const bundle = () => bucketDetails();

  const syncDomainDraft = () => {
    customDomain.set(currentBucketPref().custom_domain ?? "");
    imageStyle.set(currentBucketPref().image_style ?? "");
    const firstCors = bundle()?.cors[0];
    if (firstCors) {
      corsOrigins.set(firstCors.allowed_origins.join(","));
      corsMethods.set(firstCors.allowed_methods.join(","));
      corsHeaders.set(firstCors.allowed_headers.join(","));
      corsMaxAge.set(String(firstCors.max_age_seconds ?? 600));
    }
  };

  const handleSavePrefs = () => {
    updateCurrentBucketPref({
      custom_domain: customDomain().trim() || null,
      image_style: imageStyle().trim() || null,
    });
    toast.success(t("app.save"), activeBucket() ?? "");
  };

  const handleSaveCors = async () => {
    const rule: CorsRule = {
      allowed_origins: corsOrigins().split(",").map((s) => s.trim()).filter(Boolean),
      allowed_methods: corsMethods().split(",").map((s) => s.trim().toUpperCase()).filter(Boolean),
      allowed_headers: corsHeaders().split(",").map((s) => s.trim()).filter(Boolean),
      expose_headers: ["ETag", "x-oss-request-id"],
      max_age_seconds: Number(corsMaxAge()) || 600,
    };
    try {
      await saveBucketCors(rule.allowed_origins.length > 0 ? [rule] : []);
    } catch (err) {
      toast.error(t("buckets.cors"), String(err));
    }
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      width={580}
      maxHeight={620}
      title={`${t("buckets.settings")} · ${activeBucket() ?? ""}`}
      footer={
        <View class="flex-row flex-1 items-center justify-between">
          <Button variant="ghost" size="sm" icon="refresh" label={t("app.refresh")} onPress={syncDomainDraft} />
          <View class="flex-row gap-2">
            <Button variant="ghost" size="sm" label={t("app.close")} onPress={props.onClose} />
            {tab() === "domain" ? (
              <Button variant="primary" size="sm" label={t("app.save")} onPress={handleSavePrefs} />
            ) : tab() === "cors" ? (
              <Button variant="primary" size="sm" label={t("app.save")} onPress={() => void handleSaveCors()} />
            ) : null}
          </View>
        </View>
      }
    >
      <View style={{ gap: 12 }}>
        <UnderlineTabs
          options={[
            { id: "domain", label: t("buckets.customDomain") },
            { id: "info", label: t("buckets.overviewTab") },
            { id: "cors", label: "CORS" },
            {
              id: "multipart",
              label: t("buckets.multipart"),
              badge: bundle()?.multipart_uploads.length ?? 0,
            },
          ]}
          value={tab()}
          onChange={tab.set}
        />

        <Scroll style={{ maxHeight: 400 }}>
          {tab() === "domain" ? (
            <View style={{ gap: 12 }}>
              <Field
                label={t("buckets.customDomain")}
                hint={t("buckets.customDomainHint")}
              >
                <Input
                  value={customDomain()}
                  onChangeText={customDomain.set}
                  mono
                  placeholder="https://cdn.example.com"
                />
              </Field>
              {(bundle()?.cnames ?? []).length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.muted }}>
                    {t("buckets.fetchCname")}
                  </Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={bundle()!.cnames} key={(c) => c.domain}>
                      {(cn) => (
                        <Button
                          size="xs"
                          variant={customDomain() === cn().domain ? "primary" : "secondary"}
                          label={cn().domain}
                          onPress={() => customDomain.set(cn().domain)}
                        />
                      )}
                    </Each>
                  </View>
                </View>
              ) : null}
              <Field
                label={t("buckets.imageStyle")}
                hint={t("buckets.imageStyleHint")}
              >
                <Input
                  value={imageStyle()}
                  onChangeText={imageStyle.set}
                  mono
                  placeholder="?x-oss-process=style/webp"
                />
              </Field>
            </View>
          ) : tab() === "info" ? (
            <View style={{ gap: 10 }}>
              {loadingBucketDetails() ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{t("app.loading")}</Text>
              ) : (
                <>
                  <View
                    class="rounded-(--radius) border border-line bg-inset p-3"
                    style={{ gap: 8, borderRadius: radius.inset }}
                  >
                    <InfoRow
                      label={t("buckets.region")}
                      value={
                        bundle()?.info?.location
                          ? `${formatRegionLabel(bundle()!.info!.location, settings().locale)} (${bundle()!.info!.location})`
                          : "—"
                      }
                    />
                    <View class="flex-row items-center justify-between gap-2">
                      <Text style={{ fontSize: 12, color: colors.muted }}>{t("buckets.acl")}</Text>
                      {(() => {
                        const acl = formatAclInfo(bundle()?.info?.acl, settings().locale);
                        return acl ? (
                          <Badge label={acl.label} tone={acl.tone} />
                        ) : (
                          <Text style={{ fontSize: 12, color: colors.text }}>—</Text>
                        );
                      })()}
                    </View>
                    <InfoRow
                      label={t("buckets.blockPublicAccess")}
                      value={
                        bundle()?.info?.block_public_access === true
                          ? t("buckets.versioningEnabled")
                          : bundle()?.info?.block_public_access === false
                            ? t("buckets.versioningOff")
                            : "—"
                      }
                    />
                    <InfoRow
                      label={t("buckets.storageClass")}
                      value={formatStorageClassLabel(bundle()?.info?.storage_class, settings().locale)}
                    />
                    <InfoRow
                      label={t("buckets.redundancy")}
                      value={formatRedundancyLabel(bundle()?.info?.data_redundancy_type, settings().locale)}
                    />
                    <InfoRow
                      label={t("buckets.versioning")}
                      value={
                        bundle()?.info?.versioning
                          ? bundle()!.info!.versioning!.toLowerCase() === "enabled"
                            ? t("buckets.versioningEnabled")
                            : t("buckets.versioningOff")
                          : "—"
                      }
                    />
                    <View class="flex-row items-center justify-between gap-2">
                      <Text style={{ fontSize: 12, color: colors.muted }}>{t("buckets.metaQuery")}</Text>
                      <Badge
                        label={
                          bundle()?.meta_query?.state?.toLowerCase() === "running"
                            ? t("buckets.metaQueryRunning")
                            : t("buckets.metaQueryOff")
                        }
                        tone={bundle()?.meta_query?.state?.toLowerCase() === "running" ? "info" : "neutral"}
                      />
                    </View>
                    <InfoRow
                      label={t("buckets.transferAccel")}
                      value={bundle()?.info?.transfer_acceleration ? "Enabled" : "Off"}
                    />
                    <InfoRow
                      label={t("buckets.createdAt")}
                      value={formatTimestamp(null, bundle()?.info?.creation_date)}
                    />
                    <InfoRow label={t("buckets.usage")} value={bundle()?.stat ? formatBytes(bundle()!.stat!.storage_bytes) : "—"} />
                    <InfoRow label={t("buckets.objects")} value={bundle()?.stat ? String(bundle()!.stat!.object_count) : "—"} />
                    <CopyEndpointRow
                      label={t("buckets.extranetEndpoint")}
                      value={bundle()?.info?.extranet_endpoint ?? "—"}
                    />
                    <CopyEndpointRow
                      label={t("buckets.intranetEndpoint")}
                      value={bundle()?.info?.intranet_endpoint ?? "—"}
                    />
                  </View>

                  {bucketStatBreakdown(bundle()?.stat, settings().locale).length > 0 ? (
                    <View
                      class="rounded-(--radius) border border-line bg-inset p-3"
                      style={{ gap: 6, borderRadius: radius.inset }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: "600", color: colors.muted }}>
                        {t("buckets.storageBreakdown")}
                      </Text>
                      <Each of={bucketStatBreakdown(bundle()?.stat, settings().locale)} key={(r) => r.key}>
                        {(row) => (
                          <View class="flex-row items-center justify-between gap-2">
                            <Text style={{ flex: 1, fontSize: 12, color: colors.text }}>
                              {row().label}
                            </Text>
                            <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                              {row().objectCount !== null ? `${row().objectCount} ${t("buckets.objects")}` : ""}
                            </Text>
                            <Text
                              style={{
                                width: 84,
                                textAlign: "right",
                                fontSize: 12,
                                fontWeight: "500",
                                color: colors.text,
                                fontVariant: ["tabular-nums"],
                              }}
                            >
                              {formatBytes(row().bytes)}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  ) : null}

                  <View
                    class="rounded-(--radius) border border-line bg-inset p-3"
                    style={{ gap: 8, borderRadius: radius.inset }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.muted }}>
                      {t("buckets.governanceSection")}
                    </Text>
                    <InfoRow
                      label={t("buckets.encryption")}
                      value={
                        bundle()?.encryption
                          ? bundle()!.encryption!.kms_master_key_id
                            ? `${bundle()!.encryption!.sse_algorithm} (${bundle()!.encryption!.kms_master_key_id!.slice(0, 12)})`
                            : bundle()!.encryption!.sse_algorithm
                          : t("buckets.encryptionNone")
                      }
                    />
                    <View style={{ gap: 3 }}>
                      <View class="flex-row items-center justify-between gap-2">
                        <Text style={{ fontSize: 12, color: colors.muted }}>{t("buckets.referer")}</Text>
                        <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text, fontVariant: ["tabular-nums"] }}>
                          {bundle()?.referer
                            ? `${bundle()!.referer!.allow_empty_referer ? t("buckets.refererAllowEmpty") : t("buckets.refererDisallowEmpty")} · ${t("buckets.refererRulesCount", {
                                allow: bundle()!.referer!.referer_list.length,
                                deny: bundle()!.referer!.referer_blacklist.length,
                              })}`
                            : "—"}
                        </Text>
                      </View>
                      {(bundle()?.referer?.referer_list ?? []).length > 0 ? (
                        <Text style={{ fontSize: 11, color: colors.faint, fontFamily: "monospace", numberOfLines: 2 }}>
                          {bundle()!.referer!.referer_list.slice(0, 4).join(", ")}
                        </Text>
                      ) : null}
                    </View>
                    <View style={{ gap: 4 }}>
                      <Text style={{ fontSize: 12, color: colors.muted }}>{t("buckets.lifecycle")}</Text>
                      {(bundle()?.lifecycle ?? []).length === 0 ? (
                        <Text style={{ fontSize: 11, color: colors.faint }}>{t("buckets.lifecycleEmpty")}</Text>
                      ) : (
                        <Each of={bundle()!.lifecycle!} key={(r, idx) => `${idx}:${r.id ?? r.prefix}`}>
                          {(rule) => {
                            const parts: string[] = [];
                            if (rule().expiration_days) {
                              parts.push(t("buckets.lifecycleExpireDays", { days: rule().expiration_days! }));
                            }
                            for (const tr of rule().transitions) {
                              if (tr.days) {
                                parts.push(
                                  t("buckets.lifecycleTransitionDays", {
                                    days: tr.days,
                                    cls: formatStorageClassLabel(tr.storage_class, settings().locale),
                                  }),
                                );
                              }
                            }
                            return (
                              <View class="flex-row items-center justify-between gap-2">
                                <Text style={{ flex: 1, fontSize: 11, color: colors.text, fontFamily: "monospace", numberOfLines: 1 }}>
                                  {rule().prefix || "*"}
                                </Text>
                                <Badge
                                  label={rule().status}
                                  tone={rule().status.toLowerCase() === "enabled" ? "info" : "neutral"}
                                />
                                <Text style={{ fontSize: 11, color: colors.muted, fontVariant: ["tabular-nums"] }}>
                                  {parts.join(" · ") || rule().id || "—"}
                                </Text>
                              </View>
                            );
                          }}
                        </Each>
                      )}
                    </View>
                    <View style={{ gap: 4 }}>
                      <Text style={{ fontSize: 12, color: colors.muted }}>{t("buckets.tags")}</Text>
                      {(bundle()?.tags ?? []).length === 0 ? (
                        <Text style={{ fontSize: 11, color: colors.faint }}>{t("buckets.tagsEmpty")}</Text>
                      ) : (
                        <View class="flex-row flex-wrap gap-1.5">
                          <Each of={bundle()!.tags!} key={(tg) => tg.key}>
                            {(tag) => <Badge label={`${tag().key}=${tag().value}`} tone="neutral" mono />}
                          </Each>
                        </View>
                      )}
                    </View>
                  </View>
                </>
              )}
            </View>
          ) : tab() === "cors" ? (
            <View style={{ gap: 10 }}>
              <Field label={t("buckets.corsOrigins")}>
                <Input value={corsOrigins()} onChangeText={corsOrigins.set} mono />
              </Field>
              <Field label={t("buckets.corsMethods")}>
                <Input value={corsMethods()} onChangeText={corsMethods.set} mono />
              </Field>
              <Field label={t("buckets.corsHeaders")}>
                <Input value={corsHeaders()} onChangeText={corsHeaders.set} mono />
              </Field>
              <Field label={t("buckets.corsMaxAge")}>
                <Input value={corsMaxAge()} onChangeText={corsMaxAge.set} mono />
              </Field>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {(bundle()?.multipart_uploads ?? []).length === 0 ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>No incomplete multipart uploads.</Text>
              ) : (
                <Each of={bundle()!.multipart_uploads} key={(u) => u.upload_id}>
                  {(u) => (
                    <View
                      class="flex-row items-center justify-between rounded-(--radius) border border-line bg-inset px-3 py-2"
                      style={{ borderRadius: radius.inset }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={{ fontSize: 12, color: colors.text, fontFamily: "monospace", numberOfLines: 1 }}>
                          {u().key}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.muted, fontFamily: "monospace" }}>
                          {u().upload_id.slice(0, 18)}…
                        </Text>
                      </View>
                      <IconButton
                        icon="trash"
                        variant="danger"
                        ariaLabel="Abort multipart"
                        onPress={() => void abortBucketMultipart(u().key, u().upload_id)}
                      />
                    </View>
                  )}
                </Each>
              )}
            </View>
          )}
        </Scroll>
      </View>
    </Dialog>
  );
}

function InfoRow(props: { label: string; value: string; mono?: boolean }) {
  return (
    <View class="flex-row items-center justify-between gap-2">
      <Text style={{ fontSize: 12, color: colors.muted }}>{props.label}</Text>
      <Text
        style={{
          fontSize: 12,
          fontWeight: "500",
          color: colors.text,
          fontFamily: props.mono ? "monospace" : undefined,
          fontVariant: ["tabular-nums"],
        }}
      >
        {props.value}
      </Text>
    </View>
  );
}

function CopyEndpointRow(props: { label: string; value: string }) {
  const canCopy = () => props.value && props.value !== "—";
  return (
    <View class="flex-row items-center justify-between gap-2">
      <Text style={{ fontSize: 12, color: colors.muted }}>{props.label}</Text>
      <View class="flex-row items-center gap-1.5" style={{ flexShrink: 1 }}>
        <Text
          style={{
            fontSize: 11,
            fontWeight: "500",
            color: colors.text,
            fontFamily: "monospace",
            numberOfLines: 1,
          }}
        >
          {props.value}
        </Text>
        {canCopy() ? (
          <IconButton
            icon="copy"
            ariaLabel={t("app.copy")}
            size={20}
            iconSize={12}
            onPress={() => {
              Clipboard.writeText(props.value);
              toast.success(t("app.copied"), props.value);
            }}
          />
        ) : null}
      </View>
    </View>
  );
}
