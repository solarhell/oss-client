import { effect, setColorScheme, signal } from "nsh";
import { Application } from "nsh/desktop";
import { setLocale } from "nsh/i18n";
import { nativeApi, type AppSettings, type BucketPref, type PersistedAppState } from "../services/native";
import { toast } from "../ui";

const initialDiskState: PersistedAppState = (() => {
  try {
    return nativeApi.loadState();
  } catch {
    return {
      accounts: [],
      active_account_id: null,
      bucket_prefs: {},
      settings: {
        theme: "system",
        locale: "zh-CN",
        paging: 200,
        show_type: "table",
        hidden_del_btn: false,
        delete_no_ask: false,
        upload_no_ask: false,
        is_overwrite: true,
        auto_copy_after_upload: false,
        copy_type: "url",
        paste_naming: "datetime_rand",
        expires_secs: 3600,
        download_dir: "/tmp",
        global_proxy: "",
        tray_account_id: null,
        tray_bucket: null,
        tray_prefix: null,
        launch_at_login: false,
        inspector_open: true,
        queue_open: false,
        auto_fetch_object_acl: true,
      },
    };
  }
})();

export const INITIAL_STATE = initialDiskState;

export const settings = signal<AppSettings>(initialDiskState.settings);
export const bucketPrefs = signal<Record<string, BucketPref>>(initialDiskState.bucket_prefs);
export const activePage = signal<"workspace" | "settings">("workspace");
export const showAccountsModal = signal(false);
export const showCommandPalette = signal(false);
export const showGalleryModal = signal(false);
export const showSyncModal = signal(false);

export function initSettingsReactions() {
  effect(() => {
    const s = settings();
    try {
      setColorScheme(s.theme);
    } catch {
      // Ignore outside host during headless unit startup
    }
    try {
      setLocale(s.locale);
    } catch {
      // Ignore invalid locale fallback
    }
  });
}

export function updateSettings(patch: Partial<AppSettings>) {
  const next: AppSettings = { ...settings(), ...patch };
  settings.set(next);
  try {
    nativeApi.saveSettings(next);
    if (patch.launch_at_login !== undefined) {
      Application.setLaunchAtLogin(patch.launch_at_login).catch(() => {});
    }
  } catch (err) {
    toast.error("Failed saving preferences", String(err));
  }
}
