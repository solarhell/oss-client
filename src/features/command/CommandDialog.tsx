import { computed } from "nsh";
import { t } from "nsh/i18n";
import { nativeApi } from "../../services/native";
import { accounts, activeAccount, selectAccount } from "../../stores/accounts";
import { activeBucket, buckets, refreshBuckets, selectBucket } from "../../stores/buckets";
import {
  filteredObjects,
  inspectorOpen,
  loadObjects,
  navigatePrefix,
  prefix,
  selectObjectKey,
} from "../../stores/browser";
import {
  activePage,
  showAccountsModal,
  showCommandPalette,
  showSyncModal,
} from "../../stores/settings";
import { resetSyncDialog } from "../../stores/sync";
import { pasteClipboardToUpload, queueOpen } from "../../stores/transfers";
import { CommandPalette, Dialog, type CommandPaletteItem, type IconName } from "../../ui";

export function CommandDialog() {
  const entries = computed(() => {
    const list: CommandPaletteItem[] = [];
    const icons = new Map<string, IconName>();
    const details = new Map<string, string>();

    const push = (item: CommandPaletteItem, icon: IconName, detail?: string) => {
      list.push(item);
      icons.set(item.id, icon);
      if (detail) details.set(item.id, detail);
    };

    // Quick actions
    push({ id: "act:upload", label: t("browser.uploadFiles"), group: "Actions", shortcut: "mod+shift+u" }, "upload");
    push({ id: "act:paste", label: t("browser.pasteUpload"), group: "Actions", shortcut: "mod+v" }, "clipboard");
    push({ id: "act:sync", label: t("browser.syncFolder"), group: "Actions" }, "sync");
    push({ id: "act:refresh", label: t("app.refresh"), group: "Actions", shortcut: "mod+r" }, "refresh");
    push({ id: "act:accounts", label: t("accounts.title"), group: "Actions" }, "switch-account");
    push({ id: "act:settings", label: t("settings.title"), group: "Actions" }, "settings");
    push({ id: "act:inspector", label: t("inspector.title"), group: "View", shortcut: "mod+i" }, "panel-right");
    push({ id: "act:queue", label: t("transfers.title"), group: "View", shortcut: "mod+j" }, "panel-bottom");

    // Buckets
    for (const b of buckets()) {
      push(
        {
          id: `bkt:${b.name}`,
          label: b.name,
          group: t("buckets.title"),
          checked: b.name === activeBucket(),
        },
        "bucket",
        b.region ?? b.location ?? undefined,
      );
    }

    // Accounts
    for (const a of accounts()) {
      push(
        {
          id: `acc:${a.uuid}`,
          label: a.name,
          group: t("accounts.title"),
          checked: a.uuid === activeAccount()?.uuid,
        },
        "cloud",
        `${a.provider} · ${a.region || a.endpoint || ""}`,
      );
    }

    // Objects in current folder (up to 60)
    for (const o of filteredObjects().slice(0, 60)) {
      push(
        {
          id: `obj:${o.key}`,
          label: o.name,
          group: "Current Folder",
          keywords: [o.key],
        },
        o.is_dir ? "folder" : "file",
        o.key,
      );
    }

    return { list, icons, details };
  });

  const handleSelect = async (id: string) => {
    showCommandPalette.set(false);
    if (id === "act:accounts") {
      showAccountsModal.set(true);
    } else if (id === "act:settings") {
      activePage.set("settings");
    } else if (id === "act:inspector") {
      inspectorOpen.set(!inspectorOpen());
    } else if (id === "act:queue") {
      queueOpen.set(!queueOpen());
    } else if (id === "act:refresh") {
      await loadObjects(true);
    } else if (id === "act:paste") {
      await pasteClipboardToUpload();
    } else if (id === "act:sync") {
      resetSyncDialog();
      showSyncModal.set(true);
    } else if (id === "act:upload") {
      const files = await nativeApi.pickFiles(true, t("browser.uploadFiles"));
      if (files && files.length > 0 && activeAccount() && activeBucket()) {
        await nativeApi.enqueueUploads(activeAccount()!.uuid, activeBucket()!, prefix(), files, true);
        queueOpen.set(true);
      }
    } else if (id.startsWith("bkt:")) {
      const name = id.slice(4);
      activePage.set("workspace");
      prefix.set("");
      await selectBucket(name);
      await loadObjects(true);
    } else if (id.startsWith("acc:")) {
      const uuid = id.slice(4);
      activePage.set("workspace");
      selectAccount(uuid);
      prefix.set("");
      await refreshBuckets();
      await loadObjects(true);
    } else if (id.startsWith("obj:")) {
      const key = id.slice(4);
      activePage.set("workspace");
      if (key.endsWith("/")) {
        await navigatePrefix(key);
      } else {
        selectObjectKey(key, false);
        inspectorOpen.set(true);
      }
    }
  };

  return (
    <Dialog
      open={showCommandPalette()}
      onClose={() => showCommandPalette.set(false)}
      width={580}
      maxHeight={500}
    >
      <CommandPalette
        items={entries().list}
        onSelect={(id) => void handleSelect(id)}
        onCancel={() => showCommandPalette.set(false)}
        iconById={(id) => entries().icons.get(id)}
        detailById={(id) => entries().details.get(id)}
      />
    </Dialog>
  );
}
