import { appInfo, cleanup, computed, effect, keymap, Notifications, Text, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup, TitleBar } from "nsh/base";
import { Application, currentWindow, Menu, titleBar, Tray } from "nsh/desktop";
import { t } from "nsh/i18n";
import { promptForUpdate } from "nsh/updater";
import trayIcon from "../../../assets/tray.svg";
import { nativeApi, providerBadgeShort } from "../../services/native";
import { activeAccount, isReadOnlyAccount } from "../../stores/accounts";
import { activeBucket, refreshBuckets } from "../../stores/buckets";
import { goUpPrefix, inspectorOpen, loadObjects, prefix } from "../../stores/browser";
import {
  activePage,
  initSettingsReactions,
  settings,
  showAccountsModal,
  showCommandPalette,
  showGalleryModal,
  showSyncModal,
  updateSettings,
} from "../../stores/settings";
import { resetSyncDialog } from "../../stores/sync";
import {
  enqueueUploadPaths,
  initTransferCompletionObserver,
  pasteClipboardToUpload,
  queueOpen,
  transferSnapshot,
} from "../../stores/transfers";
import { alpha, colors, focusRing, hovered, radius } from "../../theme";
import { Badge, Button, Icon, IconButton, Kbd, Toaster, toast } from "../../ui";
import { UiGalleryModal } from "../../ui/UiGallery";
import { AccountModal } from "../accounts/AccountModal";
import { BucketBrowser } from "../browser/BucketBrowser";
import { BucketSidebar } from "../buckets/BucketSidebar";
import { CommandDialog } from "../command/CommandDialog";
import { InspectorDrawer } from "../inspector/InspectorDrawer";
import { SettingsView } from "../settings/SettingsView";
import { SyncModal } from "../sync/SyncModal";
import { TransferDrawer } from "../transfers/TransferDrawer";

export function WorkspaceShell() {
  initSettingsReactions();
  initTransferCompletionObserver();

  const win = (() => {
    try {
      return currentWindow();
    } catch {
      return null;
    }
  })();

  if (activeAccount()) {
    void refreshBuckets().then(() => loadObjects(true));
  }

  const pickAndUploadToActive = async () => {
    const acc = activeAccount();
    const bkt = activeBucket();
    if (!acc || !bkt) {
      showAccountsModal.set(true);
      return;
    }
    const paths = await nativeApi.pickFiles(true, t("browser.uploadFiles"));
    if (paths && paths.length > 0) {
      enqueueUploadPaths(paths);
    }
  };

  const pickAndQuickUploadTray = async () => {
    const s = settings();
    const accId = s.tray_account_id ?? activeAccount()?.uuid;
    const bkt = s.tray_bucket ?? activeBucket();
    if (!accId || !bkt) {
      win?.focus();
      showAccountsModal.set(true);
      toast.warn(t("settings.trayTarget"));
      return;
    }
    const paths = await nativeApi.pickFiles(true, t("browser.uploadFiles"));
    if (paths && paths.length > 0) {
      const targetPrefix = s.tray_prefix ?? prefix();
      await nativeApi.enqueueUploads(accId, bkt, targetPrefix, paths, s.is_overwrite);
      try {
        await Notifications.show({
          id: "tray-upload",
          title: t("app.upload"),
          body: `${paths.length} -> ${bkt}/${targetPrefix}`,
        });
      } catch {
        // Ignore in headless test environment
      }
    }
  };

  if (win) {
    const stopClose = win.on("closePress", () => win.hide());
    const stopReopen = Application.on("reopen", () => win.focus());
    const stopOpenFiles = Application.on("openFiles", async ({ paths }) => {
      if (!paths || paths.length === 0) return;
      const s = settings();
      const accId = activeAccount()?.uuid ?? s.tray_account_id;
      const bkt = activeBucket() ?? s.tray_bucket;
      if (accId && bkt) {
        await enqueueUploadPaths(paths, { accountId: accId, bucket: bkt, prefix: prefix() });
      } else {
        win.focus();
        showAccountsModal.set(true);
      }
    });
    cleanup(() => {
      stopClose();
      stopReopen();
      stopOpenFiles();
    });
  }

  if (win && !appInfo().development) {
    try {
      void promptForUpdate({ quiet: true, locale: settings().locale });
    } catch {
      // Ignore outside packaged updater runtime
    }
  }

  // Native Desktop Application Menu synced with active state & locale
  effect(() => {
    // Track locale and reactive toggles
    void settings().locale;
    const hasBucket = !!activeBucket();
    const inspOpen = inspectorOpen();
    const qOpen = queueOpen();
    try {
      Menu.setApplicationMenu([
        {
          label: "OSS Client",
          submenu: [
            { role: "about" },
            {
              label: t("settings.checkForUpdates"),
              onSelect: () => {
                if (appInfo().development) {
                  toast.info(t("settings.updateDevOnly"));
                  return;
                }
                void promptForUpdate({ locale: settings().locale });
              },
            },
            { type: "separator" },
            {
              label: t("settings.title"),
              shortcut: "mod+,",
              onSelect: () => activePage.set(activePage() === "settings" ? "workspace" : "settings"),
            },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "showAll" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        {
          label: "File",
          submenu: [
            {
              label: t("browser.uploadFiles"),
              shortcut: "mod+shift+u",
              disabled: !hasBucket,
              onSelect: () => void pickAndUploadToActive(),
            },
            {
              label: t("browser.syncFolder"),
              disabled: !hasBucket,
              onSelect: () => {
                resetSyncDialog();
                showSyncModal.set(true);
              },
            },
            { type: "separator" },
            {
              label: t("accounts.switch"),
              shortcut: "mod+shift+a",
              onSelect: () => showAccountsModal.set(true),
            },
          ],
        },
        {
          label: "Edit",
          submenu: [
            { role: "undo" },
            { role: "redo" },
            { type: "separator" },
            { role: "cut" },
            { role: "copy" },
            { role: "paste" },
            { role: "selectAll" },
            { type: "separator" },
            {
              label: t("browser.pasteUpload"),
              shortcut: "mod+v",
              when: "notEditing",
              disabled: !hasBucket,
              onSelect: () => void pasteClipboardToUpload(),
            },
          ],
        },
        {
          label: "View",
          submenu: [
            {
              label: t("app.refresh"),
              shortcut: "mod+r",
              onSelect: () => void refreshBuckets().then(() => loadObjects(true)),
            },
            {
              label: t("command.placeholder"),
              shortcut: "mod+k",
              onSelect: () => showCommandPalette.set(!showCommandPalette()),
            },
            { type: "separator" },
            {
              label: t("inspector.title"),
              shortcut: "mod+i",
              checked: inspOpen,
              onSelect: () => inspectorOpen.set(!inspectorOpen()),
            },
            {
              label: t("transfers.title"),
              shortcut: "mod+j",
              checked: qOpen,
              onSelect: () => queueOpen.set(!queueOpen()),
            },
            { type: "separator" },
            { role: "toggleFullScreen" },
          ],
        },
        {
          label: "Window",
          submenu: [
            { role: "minimize" },
            { role: "zoom" },
            { type: "separator" },
            { role: "close" },
          ],
        },
      ]);
    } catch {
      // Ignore outside desktop runtime
    }
  });
  cleanup(() => {
    try {
      Menu.setApplicationMenu(null);
    } catch {}
  });

  // System Tray icon + menu bar quick upload
  const trayShown = computed(() => win?.state()?.visible ?? true);
  effect(() => {
    const s = settings();
    const activeCount = transferSnapshot().active_count;
    const isVisible = trayShown();
    const targetBkt = s.tray_bucket ?? activeBucket();
    try {
      Tray.set({
        icon: trayIcon,
        tooltip: targetBkt ? `OSS Client · ${targetBkt}` : "OSS Client",
        title: activeCount > 0 ? [{ text: ` ↑${activeCount}` }] : undefined,
        onClick: () => win?.focus(),
        menu: [
          {
            label: isVisible ? "Hide Window" : "Show OSS Client",
            onSelect: () => (isVisible ? win?.hide() : win?.focus()),
          },
          {
            label: targetBkt ? `Quick Upload -> ${targetBkt}` : t("browser.uploadFiles"),
            onSelect: () => void pickAndQuickUploadTray(),
          },
          {
            label: t("browser.pasteUpload"),
            onSelect: () => void pasteClipboardToUpload(),
          },
          { type: "separator" },
          {
            label: t("settings.launchAtLogin"),
            checked: s.launch_at_login,
            onSelect: () => updateSettings({ launch_at_login: !settings().launch_at_login }),
          },
          {
            label: t("settings.title"),
            onSelect: () => {
              win?.focus();
              activePage.set("settings");
            },
          },
          { type: "separator" },
          { role: "quit" },
        ],
      });
    } catch {
      // Ignore on test hosts without tray support
    }
  });
  cleanup(() => {
    try {
      Tray.set(null);
    } catch {}
  });

  // Global keyboard shortcuts
  keymap.bind("mod+k", () => showCommandPalette.set(!showCommandPalette()));
  keymap.bind("mod+shift+u", () => void pickAndUploadToActive());
  keymap.bind("mod+r", () => void refreshBuckets().then(() => loadObjects(true)));
  keymap.bind("mod+i", () => inspectorOpen.set(!inspectorOpen()));
  keymap.bind("mod+j", () => queueOpen.set(!queueOpen()));
  keymap.bind("mod+v", () => void pasteClipboardToUpload(), { when: "notEditing" });
  keymap.bind("backspace", () => void goUpPrefix(), { when: "notEditing" });

  const activeTransfersCount = () =>
    transferSnapshot().active_count + transferSnapshot().queued_count;

  const acc = () => activeAccount();

  return (
    <View class="flex-1 bg-background">
      {/* Native hidden TitleBar drag strip */}
      <TitleBar class="border-b border-line bg-card">
        <View
          class="flex-1 flex-row items-center justify-between gap-3"
          style={{ height: titleBar().height || 44, paddingLeft: 8, paddingRight: 12 }}
        >
          {/* Left: Account badge & navigation */}
          <View class="flex-row items-center gap-2" style={{ flexShrink: 0 }}>
            <View
              testID="titlebar-account-btn"
              role="button"
              onPress={() => showAccountsModal.set(true)}
              class="flex-row items-center gap-2 rounded-(--radius-control) border border-line bg-inset px-2.5 cursor-pointer"
              style={{ height: 28, borderRadius: radius.control }}
              hoverStyle={hovered()}
              focusVisibleStyle={focusRing()}
            >
              {acc() ? (
                <>
                  <Badge label={providerBadgeShort(acc()!.provider)} tone="accent" mono />
                  <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>
                    {acc()!.name}
                  </Text>
                  {isReadOnlyAccount() ? (
                    <Badge label={t("accounts.readOnlyBadge")} tone="warn" />
                  ) : null}
                  <Icon name="switch-account" size={12} tint={colors.muted} />
                </>
              ) : (
                <>
                  <Icon name="cloud" size={13} tint={colors.accent} />
                  <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>
                    {t("accounts.add")}
                  </Text>
                </>
              )}
            </View>

            {activePage() === "settings" ? (
              <Badge label={t("settings.title")} tone="info" />
            ) : null}
          </View>

          {/* Center: Command Palette trigger */}
          <View
            testID="command-palette-trigger"
            role="button"
            onPress={() => showCommandPalette.set(true)}
            class="flex-row items-center justify-between gap-2 rounded-(--radius-control) border border-line bg-inset px-3 cursor-pointer"
            style={{ width: 340, height: 28, borderRadius: radius.control }}
            hoverStyle={hovered()}
            focusVisibleStyle={focusRing()}
          >
            <View class="flex-row items-center gap-2" style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
              <Icon name="search" size={13} tint={colors.faint} />
              <Text style={{ flex: 1, fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                {t("command.placeholder")}
              </Text>
            </View>
            <Kbd label={keymap.label("mod+k")} />
          </View>

          {/* Right: Quick Upload + Drawer & Settings toggles */}
          <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
            <Button
              testID="titlebar-upload-btn"
              variant="primary"
              size="xs"
              icon="upload"
              label={t("app.upload")}
              disabled={!activeBucket() || isReadOnlyAccount()}
              onPress={() => void pickAndUploadToActive()}
            />
            <View class="flex-row items-center gap-1">
              <IconButton
                testID="toggle-queue-btn"
                icon="panel-bottom"
                ariaLabel={t("transfers.title")}
                tooltip={t("transfers.title")}
                selected={queueOpen()}
                onPress={() => queueOpen.set(!queueOpen())}
              />
              {activeTransfersCount() > 0 ? (
                <View
                  style={{
                    paddingHorizontal: 5,
                    height: 16,
                    borderRadius: 999,
                    backgroundColor: alpha(colors.accent, 0.16),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 10, fontWeight: "600", color: colors.accent, fontVariant: ["tabular-nums"] }}>
                    {String(activeTransfersCount())}
                  </Text>
                </View>
              ) : null}
            </View>
            <IconButton
              testID="toggle-inspector-btn"
              icon="panel-right"
              ariaLabel={t("inspector.title")}
              tooltip={t("inspector.title")}
              selected={inspectorOpen()}
              onPress={() => inspectorOpen.set(!inspectorOpen())}
            />
            <IconButton
              testID="toggle-settings-btn"
              icon="settings"
              ariaLabel={t("settings.title")}
              tooltip={t("settings.title")}
              selected={activePage() === "settings"}
              onPress={() => activePage.set(activePage() === "settings" ? "workspace" : "settings")}
            />
          </View>
        </View>
      </TitleBar>

      {/* Main Content Area */}
      {activePage() === "settings" ? (
        <SettingsView />
      ) : (
        <ResizablePanelGroup
          class="flex-1"
          handleClass="w-[1px] bg-line hover:bg-brand active:bg-brand transition"
          handleThumbClass="h-6 w-[3px] rounded-full bg-muted-foreground opacity-0 group-hover:opacity-50"
          handleAccessibilityLabel="Resize Workspace Panels"
        >
          <ResizablePanel size={232} minSize={196} maxSize={320} fixed>
            <BucketSidebar />
          </ResizablePanel>

          <ResizablePanel minSize={380}>
            <ResizablePanelGroup
              axis="vertical"
              class="flex-1"
              handleClass="h-[1px] bg-line hover:bg-brand active:bg-brand transition"
              handleThumbClass="w-6 h-[3px] rounded-full bg-muted-foreground opacity-0 group-hover:opacity-50"
              handleAccessibilityLabel="Resize Transfer Drawer"
            >
              <ResizablePanel minSize={240}>
                <BucketBrowser />
              </ResizablePanel>
              <ResizablePanel
                size={216}
                minSize={132}
                maxSize={380}
                fixed
                visible={queueOpen()}
              >
                <TransferDrawer />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>

          <ResizablePanel
            size={296}
            minSize={240}
            maxSize={420}
            fixed
            visible={inspectorOpen()}
          >
            <InspectorDrawer />
          </ResizablePanel>
        </ResizablePanelGroup>
      )}

      {/* Global Overlays & Modals */}
      <AccountModal
        open={showAccountsModal()}
        onClose={() => showAccountsModal.set(false)}
      />
      <CommandDialog />
      <SyncModal
        open={showSyncModal()}
        onClose={() => showSyncModal.set(false)}
      />
      <UiGalleryModal open={showGalleryModal()} onClose={() => showGalleryModal.set(false)} />
      <Toaster />
    </View>
  );
}
