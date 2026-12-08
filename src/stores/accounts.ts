import { computed, signal } from "nsh";
import { t } from "nsh/i18n";
import {
  nativeApi,
  type AccountProfile,
  type CliProfileSummary,
  type ConnectionReport,
  type PersistedAppState,
  type ProviderPreset,
} from "../services/native";
import { toast } from "../ui";
import { INITIAL_STATE, bucketPrefs, settings } from "./settings";

export const presets: ProviderPreset[] = (() => {
  try {
    return nativeApi.providerPresets();
  } catch {
    return [];
  }
})();

export const accounts = signal<AccountProfile[]>(INITIAL_STATE.accounts);
export const activeAccountId = signal<string | null>(INITIAL_STATE.active_account_id ?? null);
export const activeAccount = computed(
  () => accounts().find((a) => a.uuid === activeAccountId()) ?? null,
);
export const isReadOnlyAccount = computed(() => Boolean(activeAccount()?.read_only));
export const cliProfiles = signal<CliProfileSummary[]>([]);
export const loadingCliProfiles = signal(false);
export const importingCliProfiles = signal(false);
export const testingConnection = signal(false);
export const lastConnectionReport = signal<ConnectionReport | null>(null);

function applyDiskState(next: PersistedAppState) {
  accounts.set(next.accounts);
  activeAccountId.set(next.active_account_id ?? next.accounts[0]?.uuid ?? null);
  bucketPrefs.set(next.bucket_prefs);
  settings.set(next.settings);
}

export function selectAccount(uuid: string | null) {
  activeAccountId.set(uuid);
  try {
    nativeApi.setActiveAccount(uuid);
  } catch {
    // ignore in mocked mode
  }
}

export function upsertAccount(profile: AccountProfile) {
  const next = nativeApi.upsertAccount(profile);
  applyDiskState(next);
  toast.success(t("app.save"), profile.name);
}

export function removeAccount(uuid: string) {
  const next = nativeApi.removeAccount(uuid);
  applyDiskState(next);
}

export async function testAccountConnection(profile: AccountProfile): Promise<ConnectionReport | null> {
  testingConnection.set(true);
  lastConnectionReport.set(null);
  try {
    const rep = await nativeApi.testConnection(profile, settings().global_proxy);
    lastConnectionReport.set(rep);
    toast.success(t("accounts.connected"), `${rep.bucket_count} buckets · ${rep.latency_ms} ms`);
    return rep;
  } catch (err) {
    toast.error(t("accounts.failed"), String(err));
    return null;
  } finally {
    testingConnection.set(false);
  }
}

export async function refreshCliProfiles() {
  loadingCliProfiles.set(true);
  try {
    cliProfiles.set(await nativeApi.detectCliProfiles());
  } catch {
    cliProfiles.set([]);
  } finally {
    loadingCliProfiles.set(false);
  }
}

export async function importCliProfiles(ids: string[]) {
  importingCliProfiles.set(true);
  try {
    const res = await nativeApi.importCliProfiles(ids);
    applyDiskState(res.state);
    toast.success(t("accounts.importCli"), res.report.names.join(", "));
    return res.report;
  } finally {
    importingCliProfiles.set(false);
  }
}
