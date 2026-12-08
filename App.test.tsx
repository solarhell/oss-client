import { expect, open, test } from "nsh/test";
import type { PersistedAppState } from "./src/services/native";

function makePopulatedState(overrides: Record<string, unknown> = {}): PersistedAppState {
  return {
    accounts: [
      {
        uuid: "acc-aliyun-1",
        provider: "aliyun",
        name: "Prod Aliyun",
        remark: "Production",
        access_key: "LTAI5tDemoKey0001",
        secret_key: "DemoSecretKey0001",
        endpoint: "oss-cn-hangzhou.aliyuncs.com",
        region: "cn-hangzhou",
        force_path_style: false,
        default_bucket: "prod-media",
      },
      {
        uuid: "acc-r2-2",
        provider: "r2",
        name: "Edge R2",
        access_key: "r2access0002",
        secret_key: "r2secret0002",
        account_id: "cf-acct-99",
        region: "auto",
        force_path_style: true,
        default_bucket: "cdn-assets",
      },
    ],
    active_account_id: "acc-aliyun-1",
    bucket_prefs: {
      "acc-aliyun-1::prod-media": {
        custom_domain: "https://cdn.example.com",
        image_style: "?x-oss-process=style/webp",
      },
    },
    settings: {
      theme: "light",
      locale: "en",
      paging: 200,
      show_type: "table",
      hidden_del_btn: false,
      delete_no_ask: false,
      upload_no_ask: true,
      is_overwrite: true,
      auto_copy_after_upload: false,
      copy_type: "url",
      paste_naming: "datetime_rand",
      expires_secs: 3600,
      download_dir: "/tmp/Downloads",
      global_proxy: "",
      tray_account_id: null,
      tray_bucket: null,
      tray_prefix: null,
      launch_at_login: false,
      inspector_open: true,
      queue_open: false,
      auto_fetch_object_acl: true,
      ...overrides,
    },
  };
}

function makeCommonModules(stateObj: ReturnType<typeof makePopulatedState>) {
  const bucketsByAcc: Record<string, unknown[]> = {
    "acc-aliyun-1": [
      { name: "prod-media", region: "cn-hangzhou", location: "oss-cn-hangzhou" },
      { name: "backup-cold", region: "cn-hangzhou", location: "oss-cn-hangzhou" },
    ],
    "acc-r2-2": [{ name: "cdn-assets", region: "auto", location: "auto" }],
  };

  const pageObjects: Record<string, unknown[]> = {
    "prod-media::": [
      { key: "assets/", name: "assets", is_dir: true, size: 0, etag: null, last_modified_ms: null, storage_class: null, mime_type: null },
      { key: "config.json", name: "config.json", is_dir: false, size: 2048, etag: "etag-cfg", last_modified_ms: 1733550000000, storage_class: "Standard", mime_type: "application/json" },
      { key: "banner.png", name: "banner.png", is_dir: false, size: 102400, etag: "etag-png", last_modified_ms: 1733551000000, storage_class: "Standard", mime_type: "image/png" },
      { key: "README.md", name: "README.md", is_dir: false, size: 4096, etag: "etag-md", last_modified_ms: 1733552000000, storage_class: "Standard", mime_type: "text/markdown" },
    ],
    "prod-media::assets/": [
      { key: "assets/logo.svg", name: "logo.svg", is_dir: false, size: 1536, etag: "etag-svg", last_modified_ms: 1733553000000, storage_class: "Standard", mime_type: "image/svg+xml" },
    ],
    "backup-cold::": [
      { key: "archive-2026.tar.gz", name: "archive-2026.tar.gz", is_dir: false, size: 52428800, etag: "etag-tar", last_modified_ms: 1733540000000, storage_class: "Archive", mime_type: "application/gzip" },
    ],
    "cdn-assets::": [
      { key: "index.html", name: "index.html", is_dir: false, size: 1024, etag: "etag-html", last_modified_ms: 1733554000000, storage_class: "Standard", mime_type: "text/html" },
    ],
  };

  return {
    "oss-native": {
      "OssBridge.sdkVersion": "0.1.0",
      "OssBridge.loadStateJson": JSON.stringify(stateObj),
      "OssBridge.detectCliProfiles": async () => "[]",
      "OssBridge.importCliProfiles": async () =>
        JSON.stringify({ state: stateObj, report: { imported_count: 0, names: [] } }),
      "OssBridge.cacheDir": "/tmp/oss-client-cache",
      "OssBridge.defaultDownloadsDir": "/tmp/Downloads",
      "OssBridge.presignUrl": "https://cdn.example.com/config.json?OSSAccessKeyId=demo&Signature=sig",
      "OssBridge.publicUrl": "https://cdn.example.com/config.json",
      "OssBridge.saveSettingsJson": () => {},
      "OssBridge.saveBucketPref": () => {},
      "OssBridge.setActiveAccount": () => {},
      "OssBridge.listBuckets": async (accountId: string) =>
        JSON.stringify(bucketsByAcc[accountId] ?? []),
      "OssBridge.bucketDetails": async (_accountId: string, bucket: string) =>
        JSON.stringify({
          stat:
            bucket === "prod-media"
              ? {
                  storage_bytes: 13107200,
                  object_count: 42,
                  standard_storage_bytes: 10485760,
                  standard_object_count: 30,
                  ia_storage_bytes: 2621440,
                  ia_object_count: 12,
                }
              : { storage_bytes: 13107200, object_count: 7 },
          info: {
            name: bucket,
            location: bucket === "backup-cold" ? "oss-cn-hongkong" : "oss-cn-hangzhou",
            acl: bucket === "prod-media" ? "public-read" : "private",
            storage_class: bucket === "backup-cold" ? "Archive" : "Standard",
            data_redundancy_type: bucket === "backup-cold" ? "LRS" : "ZRS",
            versioning: bucket === "prod-media" ? "Enabled" : "Suspended",
            transfer_acceleration: true,
            extranet_endpoint: `${bucket}.oss-cn-hangzhou.aliyuncs.com`,
            intranet_endpoint: `${bucket}.oss-cn-hangzhou-internal.aliyuncs.com`,
          },
          cnames: [{ domain: "cdn.example.com", status: "Enabled" }],
          cors: [{ allowed_origins: ["*"], allowed_methods: ["GET", "HEAD"], allowed_headers: ["*"], expose_headers: [], max_age_seconds: 600 }],
          multipart_uploads: [],
          referer:
            bucket === "prod-media"
              ? {
                  allow_empty_referer: false,
                  referer_list: ["https://*.example.com"],
                  referer_blacklist: [],
                }
              : null,
          encryption: bucket === "prod-media" ? { sse_algorithm: "AES256" } : null,
          lifecycle:
            bucket === "prod-media"
              ? [
                  {
                    id: "clean-tmp",
                    prefix: "tmp/",
                    status: "Enabled",
                    expiration_days: 30,
                    transitions: [],
                  },
                ]
              : [],
          tags: bucket === "prod-media" ? [{ key: "env", value: "prod" }] : [],
          meta_query:
            bucket === "prod-media"
              ? { state: "Running", phase: "IncrementalScanning" }
              : null,
        }),
      "OssBridge.bucketInfosBatch": async () =>
        JSON.stringify({
          "prod-media": {
            name: "prod-media",
            location: "oss-cn-hangzhou",
            acl: "public-read",
            storage_class: "Standard",
            data_redundancy_type: "ZRS",
            versioning: "Enabled",
          },
          "backup-cold": {
            name: "backup-cold",
            location: "oss-cn-hongkong",
            acl: "private",
            storage_class: "Archive",
            data_redundancy_type: "LRS",
          },
        }),
      "OssBridge.listObjectsPage": async (_accountId: string, paramsJson: string) => {
        const p = JSON.parse(paramsJson) as { bucket: string; prefix: string };
        const items = pageObjects[`${p.bucket}::${p.prefix}`] ?? [];
        return JSON.stringify({ items, is_truncated: false, next_continuation_token: null });
      },
      "OssBridge.headObject": async (_accountId: string, _bucket: string, key: string) =>
        JSON.stringify({
          key,
          size: 2048,
          etag: "etag-cfg",
          content_type: "application/json",
          storage_class: "Standard",
          last_modified: "2026-12-07T08:00:00Z",
          acl: key === "config.json" ? "public-read" : "private",
          metadata: { "x-oss-meta-author": "demo-user" },
        }),
      "OssBridge.objectAclsBatch": async () =>
        JSON.stringify({
          "config.json": "public-read",
          "banner.png": "private",
          "README.md": "default",
        }),
      "OssBridge.putObjectAcl": async () => {},
      "OssBridge.directoryStats": async (_acc: string, _bucket: string, pfx: string) =>
        JSON.stringify({
          prefix: pfx,
          object_count: pfx === "assets/" ? 10 : 42,
          total_bytes: pfx === "assets/" ? 3410 : 13107200,
          subdir_count: pfx === "assets/" ? 2 : 3,
          truncated: false,
          by_storage_class:
            pfx === "assets/"
              ? [
                  { storage_class: "Standard", object_count: 8, total_bytes: 2386 },
                  { storage_class: "IA", object_count: 2, total_bytes: 1024 },
                ]
              : [{ storage_class: "Standard", object_count: 42, total_bytes: 13107200 }],
        }),
      "OssBridge.readPreviewText": async () => '{\n  "service": "oss-client",\n  "version": "0.1.0"\n}',
      "OssBridge.pickFolders": async () => ["/tmp/sync-local-site"],
      "OssBridge.computeSyncDiff": async (
        _acc: string,
        bucket: string,
        prefix: string,
        localDir: string,
        mode: string,
      ) =>
        JSON.stringify({
          bucket,
          remote_prefix: prefix,
          local_dir: localDir,
          mode,
          items: [
            {
              relative_path: "dist/app.js",
              remote_key: `${prefix}dist/app.js`,
              local_path: `${localDir}/dist/app.js`,
              kind: "upload",
              bytes: 32768,
              reason: "Missing remotely",
            },
            {
              relative_path: "stale-temp.log",
              remote_key: `${prefix}stale-temp.log`,
              local_path: `${localDir}/stale-temp.log`,
              kind: "local_trash",
              bytes: 1024,
              reason: "Extra local file in Cloud-Wins mode",
            },
          ],
          upload_count: 1,
          download_count: 0,
          local_trash_count: 1,
          remote_delete_count: 0,
          unchanged_count: 4,
          transfer_bytes: 32768,
        }),
      "OssBridge.executeSync": async () =>
        JSON.stringify({
          succeeded: 2,
          failed: [],
          log_path: "/tmp/oss-client-cache/sync.log",
        }),
    },
  };
}

test("empty state opens account setup modal cleanly", async () => {
  const empty = makePopulatedState();
  empty.accounts = [];
  empty.active_account_id = null;

  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: {
      "oss-native": {
        ...makeCommonModules(empty)["oss-native"],
        "OssBridge.loadStateJson": JSON.stringify(empty),
      },
    },
  });

  expect(app.shows("Add Account")).toBe(true);
  await app.press("id:titlebar-account-btn");
  await app.waitFor("Cloud Accounts");
  expect(app.shows("Provider")).toBe(true);
  expect(app.shows("Test Connection")).toBe(true);
  expect(app.shows("Import Legacy Config")).toBe(false);
  expect(app.accessibility()).not.toBeNull();
});

test("workspace renders buckets, browses folder, previews JSON metadata and generates signed link", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  expect(app.shows("Prod Aliyun")).toBe(true);
  expect(app.shows("backup-cold")).toBe(true);
  expect(app.shows("42 Objects")).toBe(true);
  expect(app.shows("config.json")).toBe(true);
  expect(app.shows("banner.png")).toBe(true);

  // Switch to Grid view and verify cards + double-click open inspector/folder
  await app.press("Grid");
  await app.waitFor("README.md");
  await app.press("config.json");
  await app.waitFor("etag-cfg");
  expect(app.shows("Copy Signed Link")).toBe(true);
  expect(app.shows("application/json")).toBe(true);

  await app.press("Copy Signed Link");
  expect(app.clipboard()).toContain("https://cdn.example.com/config.json");
});

test("bucket delete confirmation enforces exact typed bucket name", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  await app.press("label:Delete Bucket");
  await app.waitFor("Delete Bucket prod-media");

  expect(app.enabled("text:Delete Bucket")).toBe(false);
  await app.type("id:delete-bucket-input", "prod-media");
  expect(app.enabled("text:Delete Bucket")).toBe(true);
  await app.press("Cancel");
});

test("command palette shortcut mod+k searches and switches bucket", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  await app.keyboard.press("mod+k");
  await app.waitFor("backup-cold");
  await app.press("backup-cold");
  await app.waitFor("archive-2026.tar.gz");
  expect(app.shows("archive-2026.tar.gz")).toBe(true);
});

test("three-mode folder sync requires diff preview before execution", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  await app.press("label:Sync Local Folder");
  await app.waitFor("Compute Sync Diff");

  // Pick folder & compute diff preview
  await app.press("Open");
  await app.waitFor("/tmp/sync-local-site");
  await app.press("Compute Sync Diff");
  await app.waitFor("dist/app.js");
  expect(app.shows("stale-temp.log")).toBe(true);

  await app.press("Apply Sync Plan");
  await app.waitFor("Open Sync Log");
  expect(app.shows("Open Sync Log")).toBe(true);
});

test("settings toggles production safe mode, language localization and UI gallery", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  expect(app.shows("label:Delete Bucket")).toBe(true);

  await app.press("id:toggle-settings-btn");
  await app.waitFor("Preferences");

  // Open interactive UI Gallery modal and verify controls + dismiss
  await app.press("Open UI Component Gallery");
  await app.waitFor("UI Design System Gallery");
  await app.press("Done");

  // Toggle Production Safe Mode (hides bucket delete buttons)
  await app.press("Production Safe Mode (hide delete buttons)");

  // Switch locale to zh-CN and verify localized Preferences text
  await app.press("English (en-US)");
  await app.waitFor("简体中文 (zh-CN)");
  await app.press("简体中文 (zh-CN)");
  await app.waitFor("偏好设置");
  expect(app.shows("生产防误删模式（隐藏删除按钮）")).toBe(true);

  await app.press("关闭");
  await app.waitFor("prod-media");
  expect(app.shows("label:删除 Bucket")).toBe(false);
});

test("transfer queue drawer and desktop close-to-tray lifecycle behave cleanly", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  await app.press("id:toggle-queue-btn");
  await app.waitFor("Transfer Queue");
  expect(app.shows("Active")).toBe(true);
  expect(app.shows("Completed")).toBe(true);
  expect(app.shows("Transfer queue is idle")).toBe(true);
  await app.press("Active");
  expect(app.shows("Transfer queue is idle")).toBe(true);
  await app.press("label:Collapse Transfer Queue");
  expect(app.shows("Transfer queue is idle")).toBe(false);

  // Pressing window close hides main window cleanly rather than terminating app (Tray resident)
  await app.window("main").pressClose();
  expect(app.quit()).toBe(false);
  expect(app.window("main").state()?.visible).toBe(false);
  await app.reopen();
  expect(app.window("main").state()?.visible).toBe(true);
});

test("dark mode and reduced motion render cleanly with valid accessibility tree", async () => {
  const state = makePopulatedState({ theme: "dark" });
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    colorScheme: "dark",
    reducedMotion: true,
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  expect(app.shows("config.json")).toBe(true);
  await app.press("config.json");
  await app.waitFor("etag-cfg");

  const tree = app.accessibility();
  expect(tree).not.toBeNull();
  const str = JSON.stringify(tree);
  expect(str).toContain("Preferences");
  expect(str).toContain("Inspector");
  expect(str).toContain("Transfer Queue");
});

test("filter popover filters objects by category and modified time range", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("config.json");
  expect(app.shows("banner.png")).toBe(true);

  await app.press("label:Filter");
  await app.waitFor("Modified Time");

  // Historical Dec 2024 mock items should be excluded by "Last 24 Hours"
  await app.press("Any Time");
  await app.waitFor("Last 24 Hours");
  await app.press("Last 24 Hours");
  expect(app.shows("config.json")).toBe(false);
  expect(app.shows("banner.png")).toBe(false);

  // Clearing filters restores all objects
  await app.press("Clear");
  await app.waitFor("config.json");
  expect(app.shows("banner.png")).toBe(true);
});

test("scoped prefix read-only RAM account clamps navigation root and disables uploads", async () => {
  const state = makePopulatedState();
  state.accounts = [
    {
      uuid: "acc-ram-ro",
      provider: "aliyun",
      name: "RAM Team Dev",
      access_key: "LTAI5tRamDev01",
      secret_key: "RamSecret01",
      region: "oss-cn-hangzhou",
      force_path_style: false,
      default_bucket: "prod-media",
      read_only: true,
      scoped_buckets: [
        { bucket: "prod-media", region: "oss-cn-hangzhou", prefix: "assets/" },
      ],
    },
  ];
  state.active_account_id = "acc-ram-ro";

  const requestedPrefixes: string[] = [];
  const mods = makeCommonModules(state);
  mods["oss-native"]["OssBridge.listBuckets"] = async () => {
    throw new Error("Permission denied: AccessDenied");
  };
  mods["oss-native"]["OssBridge.listObjectsPage"] = async (_acc: string, paramsJson: string) => {
    const params = JSON.parse(paramsJson) as { bucket: string; prefix: string };
    requestedPrefixes.push(params.prefix);
    return JSON.stringify({
      bucket: params.bucket,
      prefix: params.prefix,
      items: [
        {
          key: "assets/logo.svg",
          name: "logo.svg",
          is_dir: false,
          size: 1536,
          etag: "etag-svg",
          last_modified_ms: 1733553000000,
          storage_class: "Standard",
        },
      ],
      is_truncated: false,
    });
  };

  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: mods,
  });

  await app.waitFor("logo.svg");
  expect(requestedPrefixes.every((p) => p.startsWith("assets/"))).toBe(true);
  expect(app.shows("RO")).toBe(true);
  expect(app.enabled("id:titlebar-upload-btn")).toBe(false);
});

test("cli import panel renders Aliyun and Cloudflare R2 profiles and imports cleanly", async () => {
  const emptyState = makePopulatedState();
  emptyState.accounts = [];
  emptyState.active_account_id = null;

  const importedState = makePopulatedState();
  importedState.accounts = [
    {
      uuid: "acc-r2-cf",
      provider: "r2",
      name: "Cloudflare R2 (demo-cf-profile)",
      access_key: "",
      secret_key: "",
      account_id: "0123456789abcdef0123456789abcdef",
      cf_profile: "demo-cf-profile",
      region: "auto",
      force_path_style: true,
    },
  ];
  importedState.active_account_id = "acc-r2-cf";

  const mods = makeCommonModules(emptyState);
  mods["oss-native"]["OssBridge.detectCliProfiles"] = async () =>
    JSON.stringify([
      {
        id: "cf:demo-cf-profile",
        provider: "r2",
        source: "cf-cli",
        name: "Cloudflare R2 (demo-cf-profile)",
        mode: "OAuth Profile",
        region: "auto",
        ak_preview: "cf:demo-cf-profile",
        account_id: "0123456789abcdef0123456789abcdef",
        is_current: true,
      },
    ]);
  mods["oss-native"]["OssBridge.importCliProfiles"] = async () =>
    JSON.stringify({
      state: importedState,
      report: { imported_count: 1, names: ["Cloudflare R2 (demo-cf-profile)"] },
    });
  mods["oss-native"]["OssBridge.listBuckets"] = async () =>
    JSON.stringify([{ name: "r2-assets", region: "auto", location: "auto" }]);
  mods["oss-native"]["OssBridge.listObjectsPage"] = async () =>
    JSON.stringify({ items: [], is_truncated: false, next_continuation_token: null });

  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: mods,
  });

  await app.press("id:titlebar-account-btn");
  await app.waitFor("Import Local CLI");
  await app.press("Import Local CLI");
  await app.waitFor("Cloudflare R2 (demo-cf-profile)");
  await app.press("Import All");
  await app.waitFor("r2-assets");
  expect(app.shows("r2-assets")).toBe(true);
  expect(app.shows("cf CLI")).toBe(true);
});

test("bucket sidebar and header display region, ACL, storage class, redundancy and filter cleanly", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("Public Read");
  expect(app.shows("2 Buckets")).toBe(true);
  expect(app.shows("Private 1")).toBe(true);
  expect(app.shows("Public 1")).toBe(true);
  expect(app.shows("China East 1 (Hangzhou)")).toBe(true);
  expect(app.shows("Private")).toBe(true);
  expect(app.shows("Standard")).toBe(true);
  expect(app.shows("Archive")).toBe(true);
  expect(app.shows("ZRS")).toBe(true);
  expect(app.shows("New Bucket")).toBe(false);
  expect(app.shows("Public Read (Inherited)")).toBe(true);

  // Filter sidebar to Public buckets only -> backup-cold (Private) hides while prod-media remains
  await app.press("Public");
  await app.waitFor("prod-media");
  expect(app.shows("prod-media")).toBe(true);
  expect(app.shows("backup-cold")).toBe(false);
});

test("subdirectory path bar, folder row stats and directory inspector render and calculate cleanly", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("assets/");
  expect(app.shows("1 folders · 3 files · 106 KB")).toBe(true);
  expect(app.shows("Not counted")).toBe(true);

  // Select folder row -> Inspector switches to Folder Stats view
  await app.press("assets/");
  await app.waitFor("text:oss://prod-media/assets/");
  expect(app.shows("FOLDER")).toBe(true);
  expect(app.shows("Calculate Size")).toBe(true);

  await app.press("text:Calculate Size >> nth=0");
  await app.waitFor("3.33 KB");
  expect(app.shows("10")).toBe(true);
  expect(app.shows("Standard")).toBe(true);
  expect(app.shows("IA")).toBe(true);
  expect(app.shows("3.33 KB (10)")).toBe(true);

  // Enter subdirectory -> dedicated path bar displays Root + assets & current-dir live summary
  await app.press("Open Folder");
  await app.waitFor("logo.svg");
  expect(app.shows("Root")).toBe(true);
  expect(app.shows("assets")).toBe(true);
  expect(app.shows("0 folders · 1 files · 1.50 KB")).toBe(true);

  // Navigate back to Root via breadcrumb
  await app.press("Root");
  await app.waitFor("config.json");
});

test("bucket overview renders storage breakdown, governance rules, metaquery and lazy ACL setting", async () => {
  const state = makePopulatedState();
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 820,
    locale: "en",
    modules: makeCommonModules(state),
  });

  await app.waitFor("prod-media");
  await app.waitFor("MetaQuery");
  expect(app.shows("Referer")).toBe(true);

  await app.press("Bucket Settings >> nth=0");
  await app.waitFor("Overview");
  await app.press("Overview");
  await app.waitFor("AES256");
  expect(app.shows("Block empty Referer · 1 allow · 0 block")).toBe(true);
  expect(app.shows("tmp/")).toBe(true);
  expect(app.shows("Expire after 30d")).toBe(true);
  expect(app.shows("env=prod")).toBe(true);
  expect(app.shows("Running")).toBe(true);
  expect(app.shows("10.0 MB")).toBe(true);
  expect(app.shows("2.50 MB")).toBe(true);

  await app.press("text:Close");
  await app.press("id:toggle-settings-btn");
  await app.waitFor("Auto-load Object ACLs in file list (disable for Aliyun Console lazy mode)");
  await app.press("Auto-load Object ACLs in file list (disable for Aliyun Console lazy mode)");
});
