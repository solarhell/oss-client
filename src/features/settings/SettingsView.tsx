import { appInfo, Scroll, Text, View, type JSX } from "nsh";
import { t } from "nsh/i18n";
import { promptForUpdate } from "nsh/updater";
import { nativeApi } from "../../services/native";
import { accounts } from "../../stores/accounts";
import { buckets } from "../../stores/buckets";
import {
  activePage,
  settings,
  showGalleryModal,
  updateSettings,
} from "../../stores/settings";
import { colors, radius } from "../../theme";
import { Button, Field, Input, Select, Switch, toast } from "../../ui";

export function SettingsView() {
  const s = () => settings();

  return (
    <View class="flex-1 bg-background">
      <View
        class="flex-row items-center justify-between border-b border-line bg-card px-5"
        style={{ height: 42 }}
      >
        <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
          {t("settings.title")}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          label={t("app.close")}
          onPress={() => activePage.set("workspace")}
        />
      </View>

      <Scroll style={{ flex: 1 }}>
        <View style={{ width: "100%", maxWidth: 860, alignSelf: "center", padding: 24, gap: 18 }}>
          {/* Appearance & Language */}
          <SettingsCard title={t("settings.appearance")}>
            <View class="flex-row gap-4">
              <Field label={t("settings.appearance")} style={{ flex: 1 }}>
                <Select
                  items={[
                    { value: "system", title: t("settings.themeSystem") },
                    { value: "light", title: t("settings.themeLight") },
                    { value: "dark", title: t("settings.themeDark") },
                  ]}
                  value={s().theme}
                  onChange={(v) =>
                    updateSettings({ theme: (v as "system" | "light" | "dark") ?? "system" })
                  }
                />
              </Field>
              <Field label={t("settings.language")} style={{ flex: 1 }}>
                <Select
                  items={[
                    { value: "zh-CN", title: "简体中文 (zh-CN)" },
                    { value: "en", title: "English (en-US)" },
                  ]}
                  value={s().locale}
                  onChange={(v) => updateSettings({ locale: (v as "zh-CN" | "en") ?? "zh-CN" })}
                />
              </Field>
            </View>
          </SettingsCard>

          {/* Safety & Confirmations */}
          <SettingsCard title={t("settings.safety")}>
            <Switch
              checked={s().hidden_del_btn}
              onChange={(v) => updateSettings({ hidden_del_btn: v })}
              label={t("settings.hideDeleteBtn")}
            />
            <Switch
              checked={s().delete_no_ask}
              onChange={(v) => updateSettings({ delete_no_ask: v })}
              label={t("settings.deleteNoAsk")}
            />
            <Switch
              checked={s().upload_no_ask}
              onChange={(v) => updateSettings({ upload_no_ask: v })}
              label={t("settings.uploadNoAsk")}
            />
            <Switch
              checked={s().is_overwrite}
              onChange={(v) => updateSettings({ is_overwrite: v })}
              label={t("settings.overwrite")}
            />
            <Switch
              checked={s().auto_copy_after_upload}
              onChange={(v) => updateSettings({ auto_copy_after_upload: v })}
              label={t("settings.autoCopy")}
            />
            <Switch
              checked={s().auto_fetch_object_acl !== false}
              onChange={(v) => updateSettings({ auto_fetch_object_acl: v })}
              label={t("settings.autoFetchObjectAcl")}
            />
          </SettingsCard>

          {/* Formats, Paths & Network */}
          <SettingsCard title={t("settings.copyFormat")}>
            <View class="flex-row gap-4">
              <Field label={t("settings.copyFormat")} style={{ flex: 1 }}>
                <Select
                  items={[
                    { value: "url", title: "Direct URL" },
                    { value: "markdown", title: "Markdown (![name](url))" },
                  ]}
                  value={s().copy_type}
                  onChange={(v) => updateSettings({ copy_type: (v as "url" | "markdown") ?? "url" })}
                />
              </Field>
              <Field label={t("settings.pasteNaming")} style={{ flex: 1 }}>
                <Select
                  items={[
                    { value: "datetime_rand", title: "screenshot-YYYYMMDD-HHMMSS-xxxxxx" },
                    { value: "timestamp", title: "Epoch Timestamp (ms)" },
                    { value: "uuid", title: "paste-<uuid>" },
                  ]}
                  value={s().paste_naming}
                  onChange={(v) =>
                    updateSettings({
                      paste_naming: (v as "timestamp" | "uuid" | "datetime_rand") ?? "datetime_rand",
                    })
                  }
                />
              </Field>
            </View>

            <View class="flex-row gap-4">
              <Field label={t("settings.defaultExpiry")} style={{ flex: 1 }}>
                <Input
                  value={String(s().expires_secs)}
                  onChangeText={(v) => updateSettings({ expires_secs: Math.max(60, Number(v) || 3600) })}
                  mono
                />
              </Field>
              <Field label={t("settings.paging")} style={{ flex: 1 }}>
                <Input
                  value={String(s().paging)}
                  onChangeText={(v) => updateSettings({ paging: Math.min(1000, Math.max(20, Number(v) || 200)) })}
                  mono
                />
              </Field>
            </View>

            <Field label={t("settings.downloadDir")}>
              <View class="flex-row items-center gap-2">
                <Input
                  value={s().download_dir}
                  onChangeText={(v) => updateSettings({ download_dir: v })}
                  mono
                  style={{ flex: 1 }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  label={t("app.open")}
                  onPress={async () => {
                    const dir = await nativeApi.pickFolders(false, t("settings.downloadDir"));
                    if (dir?.[0]) updateSettings({ download_dir: dir[0] });
                  }}
                />
              </View>
            </Field>

            <Field
              label={t("settings.proxy")}
              hint={t("settings.proxyHint")}
            >
              <Input
                value={s().global_proxy}
                onChangeText={(v) => updateSettings({ global_proxy: v })}
                mono
                placeholder="system / direct / http://127.0.0.1:7890"
              />
            </Field>
          </SettingsCard>

          {/* System Tray & Launch */}
          <SettingsCard title={t("settings.tray")}>
            <Switch
              checked={s().launch_at_login}
              onChange={(v) => updateSettings({ launch_at_login: v })}
              label={t("settings.launchAtLogin")}
            />
            <View class="flex-row gap-4">
              <Field label={`${t("settings.trayTarget")} · Account`} style={{ flex: 1 }}>
                <Select
                  items={accounts().map((a) => ({ value: a.uuid, title: a.name }))}
                  value={s().tray_account_id ?? null}
                  onChange={(v) => updateSettings({ tray_account_id: v })}
                  cleanable
                  placeholder={t("settings.trayDefaultAccount")}
                />
              </Field>
              <Field label={`${t("settings.trayTarget")} · Bucket`} style={{ flex: 1 }}>
                <Select
                  items={buckets().map((b) => ({ value: b.name, title: b.name }))}
                  value={s().tray_bucket ?? null}
                  onChange={(v) => updateSettings({ tray_bucket: v })}
                  cleanable
                  placeholder={t("settings.trayDefaultBucket")}
                />
              </Field>
              <Field label={t("settings.trayPrefix")} style={{ width: 160 }}>
                <Input
                  value={s().tray_prefix ?? ""}
                  onChangeText={(v) => updateSettings({ tray_prefix: v })}
                  mono
                  placeholder="uploads/"
                />
              </Field>
            </View>
          </SettingsCard>

          {/* About & Updates */}
          <SettingsCard title={t("settings.about")}>
            <View class="flex-row items-center justify-between gap-4">
              <View style={{ gap: 4, flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>
                  {`${t("settings.version")}: v${appInfo().version ?? "dev"} · OSS SDK v${nativeApi.sdkVersion()}`}
                </Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {t("settings.updateAutoHint")}
                </Text>
              </View>
              <Button
                size="sm"
                variant="secondary"
                label={t("settings.checkForUpdates")}
                onPress={() => {
                  if (appInfo().development) {
                    toast.info(t("settings.updateDevOnly"));
                    return;
                  }
                  void promptForUpdate({ locale: settings().locale });
                }}
              />
            </View>
          </SettingsCard>

          {/* Tools */}
          <View class="flex-row items-center justify-between pt-1">
            <View class="flex-row items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                icon="info"
                label={t("settings.openGallery")}
                onPress={() => showGalleryModal.set(true)}
              />
            </View>
            <Button
              variant="ghost"
              size="sm"
              label={`Cache: ${nativeApi.cacheDir()}`}
              onPress={() => {
                nativeApi.revealPath(nativeApi.cacheDir());
                toast.info(nativeApi.cacheDir());
              }}
            />
          </View>
        </View>
      </Scroll>
    </View>
  );
}

function SettingsCard(props: { title: string; children?: JSX.Element }) {
  return (
    <View
      class="rounded-(--radius-card) border border-line bg-card p-4"
      style={{ gap: 12, borderRadius: radius.card }}
    >
      <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>{props.title}</Text>
      <View style={{ gap: 10 }}>{props.children}</View>
    </View>
  );
}
