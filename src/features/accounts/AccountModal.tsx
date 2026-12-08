import { Scroll, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  nativeApi,
  providerBadgeShort,
  type AccountProfile,
  type CliProfileSummary,
  type ProviderId,
  type ScopedBucket,
} from "../../services/native";
import {
  accounts,
  activeAccountId,
  cliProfiles,
  importCliProfiles,
  importingCliProfiles,
  lastConnectionReport,
  loadingCliProfiles,
  presets,
  refreshCliProfiles,
  removeAccount,
  selectAccount,
  testAccountConnection,
  testingConnection,
  upsertAccount,
} from "../../stores/accounts";
import { settings } from "../../stores/settings";
import { refreshBuckets } from "../../stores/buckets";
import { loadObjects, prefix } from "../../stores/browser";
import { alpha, colors, finish, hovered, radius } from "../../theme";
import {
  Badge,
  Button,
  Dialog,
  Field,
  Icon,
  IconButton,
  Input,
  Segmented,
  Select,
  Switch,
  toast,
} from "../../ui";

type AliyunAuthMode = "ak" | "sts" | "ram_role";
type R2AuthMode = "r2_s3" | "r2_temp" | "r2_api";

function emptyDraft(provider: ProviderId = "aliyun"): AccountProfile {
  const preset = presets.find((p) => p.id === provider);
  return {
    uuid: "",
    provider,
    name: preset?.display_name ?? "New Account",
    remark: "",
    access_key: "",
    secret_key: "",
    session_token: "",
    endpoint: "",
    region: preset?.default_region ?? "oss-cn-hangzhou",
    account_id: "",
    force_path_style: preset?.default_force_path_style ?? false,
    proxy_url: "",
    default_custom_domain: "",
    default_bucket: "",
    scoped_buckets: [],
    read_only: false,
    ram_role_arn: "",
    ram_session_name: "",
    ram_external_id: "",
    sts_region: "",
    cf_api_token: "",
    cf_profile: "",
    r2_jurisdiction: "default",
  };
}

function formatScopedRulesText(acc: AccountProfile): string {
  const list = acc.scoped_buckets ?? [];
  if (list.length === 0) return acc.default_bucket ?? "";
  return list
    .map((s) => {
      const reg = s.region ? `@${s.region}` : "";
      const p = s.prefix ? `/${s.prefix.replace(/^\/+/, "")}` : "";
      return `${s.bucket}${reg}${p}`;
    })
    .join(", ");
}

function parseScopedRulesText(raw: string): ScopedBucket[] {
  const tokens = raw
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const out: ScopedBucket[] = [];
  for (const tok of tokens) {
    const slashIdx = tok.indexOf("/");
    const head = slashIdx >= 0 ? tok.slice(0, slashIdx) : tok;
    const rawPrefix = slashIdx >= 0 ? tok.slice(slashIdx + 1).replace(/^\/+/, "") : "";
    const prefix = rawPrefix ? (rawPrefix.endsWith("/") ? rawPrefix : `${rawPrefix}/`) : null;
    const atIdx = head.indexOf("@");
    const bucket = (atIdx >= 0 ? head.slice(0, atIdx) : head).trim();
    const region = atIdx >= 0 ? head.slice(atIdx + 1).trim() || null : null;
    if (bucket) {
      out.push({ bucket, region, prefix });
    }
  }
  return out;
}

export function AccountModal(props: { open: boolean; onClose: () => void }) {
  const editingUuid = signal<string | null>(null);
  const showForm = signal(accounts().length === 0);
  const showCliImport = signal(false);

  const draft = signal<AccountProfile>(emptyDraft("aliyun"));
  const authMode = signal<AliyunAuthMode>("ak");
  const r2Mode = signal<R2AuthMode>("r2_s3");
  const scopedRulesInput = signal("");
  const stsJsonPaste = signal("");
  const r2TempPaste = signal("");
  const cliStatusMessage = signal<string | null>(null);
  const cliErrorMessage = signal<string | null>(null);

  const isCliProfileImported = (cli: CliProfileSummary) =>
    accounts().some((a) => {
      if (a.provider !== (cli.provider === "r2" ? "r2" : "aliyun")) return false;
      if (a.name === cli.name) return true;
      if (cli.provider === "r2" && a.cf_profile && cli.ak_preview === `cf:${a.cf_profile}`) return true;
      if (
        a.access_key &&
        a.access_key.length >= 4 &&
        cli.ak_preview.startsWith(a.access_key.slice(0, 4)) &&
        cli.ak_preview.endsWith(a.access_key.slice(-4))
      ) {
        return (a.ram_role_arn ?? null) === (cli.ram_role_arn ?? null);
      }
      return false;
    });

  const activePreset = () => presets.find((p) => p.id === draft().provider);
  const setField = <K extends keyof AccountProfile>(k: K, v: AccountProfile[K]) => {
    draft.set({ ...draft(), [k]: v });
  };

  const applyR2TempJson = (raw: string) => {
    r2TempPaste.set(raw);
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) return;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const src =
        typeof parsed.result === "object" && parsed.result
          ? (parsed.result as Record<string, unknown>)
          : parsed;
      const ak = String(src.accessKeyId ?? src.AccessKeyId ?? "").trim();
      const sk = String(src.secretAccessKey ?? src.SecretAccessKey ?? "").trim();
      const tk = String(src.sessionToken ?? src.SessionToken ?? "").trim();
      if (ak && sk && tk) {
        draft.set({
          ...draft(),
          access_key: ak,
          secret_key: sk,
          session_token: tk,
        });
        toast.success(t("accounts.r2ModeTemp"), ak.slice(0, 8));
      }
    } catch {
      // let user keep typing
    }
  };

  const applyStsJson = (raw: string) => {
    stsJsonPaste.set(raw);
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) return;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const src =
        typeof parsed.Credentials === "object" && parsed.Credentials
          ? (parsed.Credentials as Record<string, unknown>)
          : parsed;
      const ak = String(src.AccessKeyId ?? src.access_key_id ?? "").trim();
      const sk = String(src.AccessKeySecret ?? src.access_key_secret ?? "").trim();
      const tk = String(src.SecurityToken ?? src.security_token ?? src.sts_token ?? "").trim();
      const exp = String(src.Expiration ?? src.expiration ?? "").trim();
      if (ak && sk && tk) {
        draft.set({
          ...draft(),
          access_key: ak,
          secret_key: sk,
          session_token: tk,
          sts_expiration: exp || undefined,
        });
        toast.success(t("accounts.authModeSts"), ak.slice(0, 8));
      }
    } catch {
      // let user keep typing
    }
  };

  const startCreate = () => {
    editingUuid.set(null);
    const fresh = emptyDraft("aliyun");
    draft.set(fresh);
    authMode.set("ak");
    r2Mode.set("r2_s3");
    scopedRulesInput.set("");
    stsJsonPaste.set("");
    r2TempPaste.set("");
    lastConnectionReport.set(null);
    cliStatusMessage.set(null);
    cliErrorMessage.set(null);
    showCliImport.set(false);
    showForm.set(true);
  };

  const startEdit = (acc: AccountProfile) => {
    editingUuid.set(acc.uuid);
    draft.set({ ...acc });
    authMode.set(
      acc.ram_role_arn ? "ram_role" : acc.session_token ? "sts" : "ak",
    );
    const hasS3 = Boolean(acc.access_key?.trim() && acc.secret_key?.trim());
    r2Mode.set(
      !hasS3 && (acc.cf_api_token || acc.cf_profile)
        ? "r2_api"
        : acc.session_token
          ? "r2_temp"
          : "r2_s3",
    );
    scopedRulesInput.set(formatScopedRulesText(acc));
    stsJsonPaste.set("");
    r2TempPaste.set("");
    lastConnectionReport.set(null);
    cliStatusMessage.set(null);
    cliErrorMessage.set(null);
    showCliImport.set(false);
    showForm.set(true);
  };

  const prepareDraftForAction = (): AccountProfile => {
    const d = { ...draft() };
    const scoped = parseScopedRulesText(scopedRulesInput());
    d.scoped_buckets = scoped;
    d.default_bucket = scoped[0]?.bucket ?? (d.default_bucket?.trim() || undefined);
    if (d.provider !== "aliyun" || authMode() !== "ram_role") {
      if (authMode() !== "ram_role") d.ram_role_arn = undefined;
    }
    if (authMode() === "ak" && d.provider === "aliyun") {
      d.session_token = undefined;
    }
    if (d.provider === "r2" && r2Mode() === "r2_s3") {
      d.session_token = undefined;
    }
    if (d.provider === "r2" && r2Mode() === "r2_api") {
      d.access_key = "";
      d.secret_key = "";
      d.session_token = undefined;
    }
    return d;
  };

  const handleSave = async () => {
    const d = prepareDraftForAction();
    const isR2Api = d.provider === "r2" && r2Mode() === "r2_api";
    if (!d.name.trim()) {
      toast.warn(t("accounts.title"), "Display name is required");
      return;
    }
    if (isR2Api) {
      if (!d.cf_api_token?.trim() && !d.cf_profile?.trim()) {
        toast.warn(t("accounts.title"), "Cloudflare API Token or cf CLI profile is required");
        return;
      }
      if (d.cf_api_token?.trim() && !d.account_id?.trim()) {
        toast.warn(t("accounts.title"), "Cloudflare Account ID is required with API Token");
        return;
      }
    } else if (!d.access_key.trim() || !d.secret_key.trim()) {
      toast.warn(t("accounts.title"), "Name, AccessKey ID and AccessKey Secret are required");
      return;
    }
    if (d.provider === "aliyun" && authMode() === "ram_role" && !d.ram_role_arn?.trim()) {
      toast.warn(t("accounts.title"), "RAM Role ARN is required");
      return;
    }
    upsertAccount(d);
    if (!activeAccountId() || activeAccountId() === d.uuid) {
      prefix.set("");
      await refreshBuckets();
      await loadObjects(true);
    }
    showForm.set(false);
  };

  const handlePickAndSwitch = async (uuid: string) => {
    selectAccount(uuid);
    prefix.set("");
    await refreshBuckets();
    await loadObjects(true);
    props.onClose();
  };

  const handleImportCli = async (ids: string[]) => {
    cliErrorMessage.set(null);
    cliStatusMessage.set(null);
    try {
      const report = await importCliProfiles(ids);
      cliStatusMessage.set(
        report.names.length > 0
          ? `${t("accounts.importedBadge")}: ${report.names.join(", ")}`
          : `${report.imported_count} imported`,
      );
      showCliImport.set(false);
      showForm.set(false);
      prefix.set("");
      await refreshBuckets();
      await loadObjects(true);
    } catch (err) {
      console.error("[accounts] importCliProfiles failed:", err);
      cliErrorMessage.set(String(err));
      toast.error(t("accounts.importCli"), String(err));
    }
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      width={680}
      maxHeight={680}
      title={t("accounts.title")}
      subtitle={t("accounts.emptyHint")}
      footer={
        <View class="flex-row flex-1 items-center justify-between">
          <View class="flex-row items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon="cloud"
              label={t("accounts.importCli")}
              onPress={() => {
                cliErrorMessage.set(null);
                cliStatusMessage.set(null);
                const opening = !showCliImport();
                showCliImport.set(opening);
                showForm.set(false);
                if (opening) {
                  void refreshCliProfiles();
                }
              }}
            />
            {showForm() ? (
              <Button
                variant="secondary"
                size="sm"
                icon="globe"
                label={testingConnection() ? t("accounts.testing") : t("accounts.test")}
                disabled={testingConnection()}
                onPress={() => void testAccountConnection(prepareDraftForAction())}
              />
            ) : null}
          </View>
          <View class="flex-row items-center gap-2">
            {showForm() ? (
              <>
                {accounts().length > 0 ? (
                  <Button variant="ghost" size="sm" label={t("app.cancel")} onPress={() => showForm.set(false)} />
                ) : null}
                <Button variant="primary" size="sm" label={t("app.save")} onPress={() => void handleSave()} />
              </>
            ) : showCliImport() ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  label={t("app.cancel")}
                  onPress={() => {
                    showCliImport.set(false);
                  }}
                />
                {cliProfiles().length > 0 ? (
                  <Button
                    variant="primary"
                    size="sm"
                    icon="plus"
                    label={t("accounts.importCliAll")}
                    busy={importingCliProfiles()}
                    disabled={importingCliProfiles()}
                    onPress={() => void handleImportCli([])}
                  />
                ) : null}
              </>
            ) : (
              <Button variant="primary" size="sm" icon="plus" label={t("accounts.add")} onPress={startCreate} />
            )}
          </View>
        </View>
      }
    >
      {cliErrorMessage() ? (
        <View
          class="rounded-(--radius) border px-3 py-2"
          style={{
            borderRadius: radius.inset,
            borderColor: alpha(colors.danger, 0.35),
            backgroundColor: alpha(colors.danger, 0.08),
          }}
        >
          <Text style={{ fontSize: 12, color: colors.danger }}>{cliErrorMessage()!}</Text>
        </View>
      ) : cliStatusMessage() ? (
        <View
          class="rounded-(--radius) border px-3 py-2"
          style={{
            borderRadius: radius.inset,
            borderColor: alpha(colors.up, 0.35),
            backgroundColor: alpha(colors.up, 0.08),
          }}
        >
          <Text style={{ fontSize: 12, color: colors.up }}>{cliStatusMessage()!}</Text>
        </View>
      ) : null}
      <Scroll style={{ maxHeight: 480, flexShrink: 1 }}>
        {showCliImport() ? (
          <View style={{ gap: 10 }}>
            <Text style={{ fontSize: 12, color: colors.muted }}>
              {loadingCliProfiles()
                ? t("app.loading")
                : `${cliProfiles().length} CLI profile(s) (Aliyun CLI · ossutil · Cloudflare cf CLI)`}
            </Text>
            {cliProfiles().length === 0 ? (
              <View class="items-center justify-center py-8" style={{ gap: 6 }}>
                <Text style={{ fontSize: 13, color: colors.muted }}>
                  {loadingCliProfiles() ? t("app.loading") : t("accounts.importCliEmpty")}
                </Text>
              </View>
            ) : (
              <Each of={cliProfiles()} key={(c) => c.id}>
                {(cli) => (
                  <View
                    class="flex-row items-center justify-between rounded-(--radius) border border-line bg-inset px-3 py-2.5"
                    style={{ borderRadius: radius.inset }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View class="flex-row items-center gap-2">
                        <Badge
                          label={cli().provider === "r2" ? "R2" : "OSS"}
                          tone={cli().provider === "r2" ? "info" : "accent"}
                          mono
                        />
                        <Badge label={cli().mode} tone={cli().ram_role_arn ? "warn" : "neutral"} mono />
                        <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                          {cli().name}
                        </Text>
                        <Badge label={cli().source} tone="neutral" mono />
                        {cli().is_current ? <Badge label="Active" tone="up" /> : null}
                        {isCliProfileImported(cli()) ? <Badge label={t("accounts.importedBadge")} tone="up" /> : null}
                      </View>
                      <Text style={{ fontSize: 11, color: colors.muted, fontFamily: "monospace", numberOfLines: 1 }}>
                        {cli().ram_role_arn
                          ? `${cli().region} · ${cli().ak_preview} · ${cli().ram_role_arn}`
                          : cli().account_id
                            ? `account:${cli().account_id} · ${cli().ak_preview}`
                            : `${cli().region} · ${cli().ak_preview}`}
                      </Text>
                    </View>
                    <Button
                      variant="secondary"
                      size="xs"
                      label={t("app.confirm")}
                      busy={importingCliProfiles()}
                      disabled={importingCliProfiles()}
                      onPress={() => void handleImportCli([cli().id])}
                    />
                  </View>
                )}
              </Each>
            )}
          </View>
        ) : showForm() ? (
          <View style={{ gap: 12 }}>
            <View class="flex-row gap-3">
              <Field label={t("accounts.provider")} style={{ flex: 1 }}>
                <Select
                  items={presets.map((p) => ({ value: p.id, title: p.display_name }))}
                  value={draft().provider}
                  onChange={(val) => {
                    if (!val) return;
                    const kind = val as ProviderId;
                    const p = presets.find((x) => x.id === kind);
                    draft.set({
                      ...draft(),
                      provider: kind,
                      region: p?.default_region ?? "us-east-1",
                      force_path_style: p?.default_force_path_style ?? false,
                    });
                  }}
                />
              </Field>
              <Field label={t("accounts.displayName")} required style={{ flex: 1 }}>
                <Input
                  value={draft().name}
                  onChangeText={(v) => setField("name", v)}
                  placeholder="Production Assets"
                />
              </Field>
            </View>

            {draft().provider === "aliyun" ? (
              <Field label={t("accounts.authMode")}>
                <Segmented
                  options={[
                    { id: "ak", label: t("accounts.authModeAk") },
                    { id: "sts", label: t("accounts.authModeSts") },
                    { id: "ram_role", label: t("accounts.authModeRamRole") },
                  ]}
                  value={authMode()}
                  onChange={(id) => authMode.set(id as AliyunAuthMode)}
                />
              </Field>
            ) : draft().provider === "r2" ? (
              <Field label={t("accounts.authMode")}>
                <Segmented
                  options={[
                    { id: "r2_s3", label: t("accounts.r2ModeS3") },
                    { id: "r2_temp", label: t("accounts.r2ModeTemp") },
                    { id: "r2_api", label: t("accounts.r2ModeApi") },
                  ]}
                  value={r2Mode()}
                  onChange={(id) => r2Mode.set(id as R2AuthMode)}
                />
              </Field>
            ) : null}

            {!(draft().provider === "r2" && r2Mode() === "r2_api") ? (
              <View class="flex-row gap-3">
                <Field label={t("accounts.accessKey")} required style={{ flex: 1 }}>
                  <Input
                    value={draft().access_key}
                    onChangeText={(v) => setField("access_key", v)}
                    mono
                    placeholder={draft().provider === "r2" ? "32-char R2 Access Key ID" : "LTAI5t..."}
                  />
                </Field>
                <Field label={t("accounts.secretKey")} required style={{ flex: 1 }}>
                  <Input
                    value={draft().secret_key}
                    onChangeText={(v) => setField("secret_key", v)}
                    password
                    mono
                    placeholder="••••••••••••"
                  />
                </Field>
              </View>
            ) : null}

            {draft().provider === "r2" && r2Mode() === "r2_temp" ? (
              <Field label={t("accounts.pasteR2TempJson")} hint={t("app.optional")}>
                <Input
                  value={r2TempPaste()}
                  onChangeText={applyR2TempJson}
                  mono
                  placeholder='{"accessKeyId":"...","secretAccessKey":"...","sessionToken":"..."}'
                />
              </Field>
            ) : null}

            {draft().provider === "r2" ? (
              <View style={{ gap: 10 }}>
                <View class="flex-row gap-3">
                  <Field
                    label={t("accounts.cfApiToken")}
                    hint={t("accounts.cfApiTokenHint")}
                    style={{ flex: 1 }}
                  >
                    <Input
                      value={draft().cf_api_token ?? ""}
                      onChangeText={(v) => setField("cf_api_token", v)}
                      password
                      mono
                      placeholder="Bearer API Token"
                    />
                  </Field>
                  {r2Mode() === "r2_api" ? (
                    <Field label={t("accounts.cfProfile")} hint={t("app.optional")} style={{ width: 200 }}>
                      <Input
                        value={draft().cf_profile ?? ""}
                        onChangeText={(v) => setField("cf_profile", v)}
                        mono
                        placeholder="default / cf-profile"
                      />
                    </Field>
                  ) : (
                    <Field label={t("accounts.r2Jurisdiction")} style={{ width: 170 }}>
                      <Select
                        items={[
                          { value: "default", title: "Default (Global)" },
                          { value: "eu", title: "EU (.eu.r2...)" },
                          { value: "fedramp", title: "FedRAMP" },
                        ]}
                        value={draft().r2_jurisdiction ?? "default"}
                        onChange={(v) => setField("r2_jurisdiction", v ?? "default")}
                      />
                    </Field>
                  )}
                </View>
              </View>
            ) : null}

            {draft().provider === "aliyun" && authMode() === "ram_role" ? (
              <View style={{ gap: 10 }}>
                <Field label={t("accounts.ramRoleArn")} required>
                  <Input
                    value={draft().ram_role_arn ?? ""}
                    onChangeText={(v) => setField("ram_role_arn", v)}
                    mono
                    placeholder="acs:ram::123456789012:role/oss-readonly"
                  />
                </Field>
                <View class="flex-row gap-3">
                  <Field label={t("accounts.ramSessionName")} hint={t("app.optional")} style={{ flex: 1 }}>
                    <Input
                      value={draft().ram_session_name ?? ""}
                      onChangeText={(v) => setField("ram_session_name", v)}
                      mono
                      placeholder="oss-client"
                    />
                  </Field>
                  <Field label={t("accounts.ramExternalId")} style={{ flex: 1 }}>
                    <Input
                      value={draft().ram_external_id ?? ""}
                      onChangeText={(v) => setField("ram_external_id", v)}
                      mono
                      placeholder="optional"
                    />
                  </Field>
                  <Field label={t("accounts.stsRegion")} hint={t("app.optional")} style={{ width: 140 }}>
                    <Input
                      value={draft().sts_region ?? ""}
                      onChangeText={(v) => setField("sts_region", v)}
                      mono
                      placeholder="cn-hangzhou"
                    />
                  </Field>
                </View>
              </View>
            ) : null}

            {draft().provider === "aliyun" && authMode() === "sts" ? (
              <View style={{ gap: 10 }}>
                <Field label={t("accounts.pasteStsJson")} hint={t("app.optional")}>
                  <Input
                    value={stsJsonPaste()}
                    onChangeText={applyStsJson}
                    mono
                    placeholder='{"AccessKeyId":"STS...","AccessKeySecret":"...","SecurityToken":"..."}'
                  />
                </Field>
                <Field label={t("accounts.sessionToken")} required>
                  <Input
                    value={draft().session_token ?? ""}
                    onChangeText={(v) => setField("session_token", v)}
                    mono
                    placeholder="STS temporary security token"
                  />
                </Field>
              </View>
            ) : null}

            {activePreset()?.needs_account_id ? (
              <Field label={t("accounts.accountId")} hint={t("accounts.r2AccountIdHint")}>
                <Input
                  value={draft().account_id ?? ""}
                  onChangeText={(v) => setField("account_id", v)}
                  mono
                  placeholder="32-char Cloudflare Account ID"
                />
              </Field>
            ) : null}

            <View class="flex-row gap-3">
              <Field label={t("accounts.region")} style={{ flex: 1 }}>
                <Select
                  items={(activePreset()?.regions ?? []).map((r) => ({
                    value: r.id,
                    title: `${r.label} (${r.id})`,
                  }))}
                  searchable
                  value={draft().region ?? null}
                  onChange={(v) => setField("region", v ?? "")}
                />
              </Field>
              <Field label={t("accounts.endpoint")} hint={t("app.optional")} style={{ flex: 1 }}>
                <Input
                  value={draft().endpoint ?? ""}
                  onChangeText={(v) => setField("endpoint", v)}
                  mono
                  placeholder="https://... (auto if empty)"
                />
              </Field>
            </View>

            <View class="flex-row gap-3">
              <Field label={t("accounts.customDomainHint")} hint={t("app.optional")} style={{ flex: 1 }}>
                <Input
                  value={draft().default_custom_domain ?? ""}
                  onChangeText={(v) => setField("default_custom_domain", v)}
                  mono
                  placeholder="https://cdn.example.com"
                />
              </Field>
              <Field label={t("accounts.remark")} hint={t("app.optional")} style={{ flex: 1 }}>
                <Input
                  value={draft().remark ?? ""}
                  onChangeText={(v) => setField("remark", v)}
                  placeholder="Read-only / Env tag"
                />
              </Field>
            </View>

            <View class="flex-row gap-3">
              <Field label={t("accounts.scopedRules")} hint={t("accounts.scopedRulesHint")} style={{ flex: 1 }}>
                <Input
                  value={scopedRulesInput()}
                  onChangeText={scopedRulesInput.set}
                  mono
                  placeholder="bucket/dev/, bucket2@oss-cn-hongkong"
                />
              </Field>
              <Field label={t("accounts.proxy")} hint={`Global: ${settings().global_proxy || "system"}`} style={{ width: 210 }}>
                <Input
                  value={draft().proxy_url ?? ""}
                  onChangeText={(v) => setField("proxy_url", v)}
                  mono
                  placeholder="http://127.0.0.1:7890"
                />
              </Field>
            </View>

            {draft().provider !== "aliyun" && !(draft().provider === "r2" && r2Mode() === "r2_s3") && !(draft().provider === "r2" && r2Mode() === "r2_api") ? (
              <Field label={t("accounts.sessionToken")} hint={t("app.optional")}>
                <Input
                  value={draft().session_token ?? ""}
                  onChangeText={(v) => setField("session_token", v)}
                  mono
                  placeholder="STS / R2 temporary security token"
                />
              </Field>
            ) : null}

            <View class="flex-row items-center justify-between gap-4">
              <Switch
                checked={Boolean(draft().read_only)}
                onChange={(v) => setField("read_only", v)}
                label={t("accounts.readOnly")}
              />
              <Switch
                checked={draft().force_path_style}
                onChange={(v) => setField("force_path_style", v)}
                label={t("accounts.pathStyle")}
              />
            </View>

            {lastConnectionReport() ? (
              <View
                class="rounded-(--radius) border p-2.5 flex-row items-center justify-between"
                style={{
                  borderRadius: radius.inset,
                  borderColor: alpha(colors.up, 0.35),
                  backgroundColor: alpha(colors.up, 0.08),
                }}
              >
                <Text style={{ fontSize: 12, color: colors.up, fontVariant: ["tabular-nums"] }}>
                  {`${t("accounts.connected")} · ${lastConnectionReport()!.bucket_count} buckets · ${lastConnectionReport()!.latency_ms} ms`}
                </Text>
                <Text style={{ fontSize: 11, color: colors.muted, fontFamily: "monospace" }}>
                  {lastConnectionReport()!.endpoint}
                </Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {accounts().length === 0 ? (
              <View class="items-center justify-center py-8" style={{ gap: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                  {t("accounts.empty")}
                </Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>{t("accounts.emptyHint")}</Text>
              </View>
            ) : (
              <Each of={accounts()} key={(a) => a.uuid}>
                {(acc) => {
                  const isActive = () => acc().uuid === activeAccountId();
                  return (
                    <View
                      class="flex-row items-center justify-between rounded-(--radius) border px-3 py-2.5"
                      style={{
                        borderRadius: radius.inset,
                        borderColor: isActive() ? colors.accent : colors.line,
                        backgroundColor: isActive() ? alpha(colors.accent, 0.07) : colors.inset,
                      }}
                      hoverStyle={hovered()}
                    >
                      <View
                        role="button"
                        onPress={() => void handlePickAndSwitch(acc().uuid)}
                        class="flex-1 flex-row items-center gap-2.5 cursor-pointer"
                      >
                        <Badge label={providerBadgeShort(acc().provider)} tone={isActive() ? "accent" : "neutral"} mono />
                        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                          <View class="flex-row items-center gap-2">
                            <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                              {acc().name}
                            </Text>
                            {acc().read_only ? <Badge label={t("accounts.readOnlyBadge")} tone="warn" /> : null}
                            {acc().ram_role_arn ? <Badge label="STS Role" tone="accent" mono /> : null}
                            {acc().provider === "r2" && acc().cf_profile ? <Badge label="cf CLI" tone="info" mono /> : null}
                            {acc().provider === "r2" && !acc().access_key && acc().cf_api_token ? <Badge label="R2 API" tone="info" mono /> : null}
                            {acc().remark ? <Badge label={acc().remark!} tone="info" /> : null}
                          </View>
                          <Text style={{ fontSize: 11, color: colors.muted, fontFamily: "monospace", numberOfLines: 1 }}>
                            {`${acc().region || acc().endpoint || acc().provider} · ${
                              acc().access_key
                                ? `${acc().access_key.slice(0, 6)}•••`
                                : acc().cf_profile
                                  ? `cf:${acc().cf_profile}`
                                  : "API Token"
                            }`}
                          </Text>
                        </View>
                      </View>
                      <View class="flex-row items-center gap-1">
                        <Button
                          variant="ghost"
                          size="xs"
                          label={t("app.open")}
                          onPress={() => void handlePickAndSwitch(acc().uuid)}
                        />
                        <IconButton icon="rename" ariaLabel="Edit account" onPress={() => startEdit(acc())} />
                        <IconButton
                          icon="trash"
                          ariaLabel="Remove account"
                          variant="danger"
                          onPress={() => {
                            removeAccount(acc().uuid);
                            void refreshBuckets();
                          }}
                        />
                      </View>
                    </View>
                  );
                }}
              </Each>
            )}
          </View>
        )}
      </Scroll>
    </Dialog>
  );
}
