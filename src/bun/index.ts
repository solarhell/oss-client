import Electrobun from "electrobun/bun";
import {
	BrowserWindow,
	BrowserView,
	ApplicationMenu,
	GlobalShortcut,
	Updater,
	Utils,
} from "electrobun/bun";
import type { AppRPC } from "../shared/types";
import * as storage from "./storage";
import { wrapperFiles, isMac } from "./utils";
import { initProvider, getProvider, getCurrentBrand, aliProvider } from "./provider";

// ============================================================
// Dev server detection (for HMR)
// ============================================================

const DEV_SERVER_PORT = 5173;
const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}`;

async function getMainViewUrl(): Promise<string> {
	const channel = await Updater.localInfo.channel();
	if (channel === "dev") {
		try {
			await fetch(DEV_SERVER_URL, { method: "HEAD" });
			console.log(`HMR enabled: ${DEV_SERVER_URL}`);
			return DEV_SERVER_URL;
		} catch {
			console.log("Vite dev server not running, using bundled view.");
		}
	}
	return "views://mainview/index.html";
}

// ============================================================
// RPC handlers
// ============================================================

const rpc = BrowserView.defineRPC<AppRPC>({
	handlers: {
		requests: {
			// Storage
			storageGet: ({ key }) => storage.get(key),
			storageSet: ({ key, value }) => storage.set(key, value),
			storageRemove: ({ key }) => storage.remove(key),

			// File dialogs
			chooseFolder: async ({ startingFolder }) => {
				return Utils.openFileDialog({
					startingFolder: startingFolder || Utils.paths.home,
					canChooseFiles: false,
					canChooseDirectory: true,
					allowsMultipleSelection: false,
					allowedFileTypes: "*",
				});
			},

			openFileDialog: async (params) => {
				return Utils.openFileDialog({
					startingFolder: params.startingFolder || Utils.paths.home,
					canChooseFiles: params.canChooseFiles ?? true,
					canChooseDirectory: params.canChooseDirectory ?? false,
					allowsMultipleSelection: params.allowsMultipleSelection ?? true,
					allowedFileTypes: params.allowedFileTypes || "*",
				});
			},

			// File operations
			readDirectory: ({ paths }) => wrapperFiles(paths),

			downloadFile: async ({ url, options }) => {
				try {
					const dir = options.directory || Utils.paths.downloads;
					const folder = options.folder ? `${dir}/${options.folder}` : dir;

					// Ensure directory exists
					const { mkdirSync } = await import("node:fs");
					mkdirSync(folder, { recursive: true });

					const filename =
						options.filename || url.split("/").pop() || "download";
					const filePath = `${folder}/${filename}`;

					const response = await fetch(url);
					if (!response.ok) return false;

					const arrayBuffer = await response.arrayBuffer();
					const { writeFileSync } = await import("node:fs");
					writeFileSync(filePath, Buffer.from(arrayBuffer));

					if (options.count === 1) {
						Utils.showItemInFolder(filePath);
					}
					return true;
				} catch (e) {
					console.error("Download error:", e);
					return false;
				}
			},

			exportUrls: async ({ name, urls }) => {
				try {
					const { mkdirSync, writeFileSync } = await import("node:fs");
					const { join } = await import("node:path");
					const dir = join(Utils.paths.downloads, "oss-client");
					mkdirSync(dir, { recursive: true });
					const filePath = join(dir, name);
					writeFileSync(filePath, urls.join("\n"), "utf-8");
					Utils.showItemInFolder(filePath);
					Utils.showNotification({
						title: "导出完成",
						body: `URL 已导出到 ${filePath}`,
					});
					return true;
				} catch (e) {
					console.error("Export error:", e);
					return false;
				}
			},

			syncDirectory: async ({ files, type, mergeType }) => {
				const paths = await Utils.openFileDialog({
					startingFolder: Utils.paths.home,
					canChooseFiles: false,
					canChooseDirectory: true,
					allowsMultipleSelection: false,
					allowedFileTypes: "*",
				});
				if (!paths || paths.length === 0) return null;

				// TODO: implement diff-folder logic
				console.log("syncDirectory: selected", paths[0]);
				return { uploads: [], downloads: [], deletes: [] };
			},

			// System
			getDarkMode: () => {
				// Electrobun doesn't expose nativeTheme directly,
				// use CSS prefers-color-scheme on webview side instead
				return false;
			},

			showNotification: ({ title, body }) => {
				Utils.showNotification({ title, body });
				return true;
			},

			showItemInFolder: ({ path }) => {
				Utils.showItemInFolder(path);
				return true;
			},

			openExternal: ({ url }) => {
				return Utils.openExternal(url);
			},

			getDefaultDownloadPath: () => {
				return Utils.paths.downloads;
			},

			getPlatform: () => {
				return process.platform;
			},

			// Provider operations
			providerInit: ({ brandKey, accessKey, secretKey }) => {
				return initProvider(brandKey, accessKey, secretKey);
			},
			providerGetBuckets: async () => {
				const buckets = await getProvider().getBuckets();
				// Fetch permission for all buckets in parallel
				const brand = getCurrentBrand();
				if (brand === "aliyun") {
					await Promise.allSettled(
						buckets.map(async (b) => {
							try {
								const result = await aliProvider.getBucketPermission(b.name, b.location!);
								b.permission = result.permission;
							} catch { /* keep default permission 0 */ }
						}),
					);
				}
				return buckets;
			},
			providerCreateBucket: async ({ name, region, storageClass, acl }) => {
				const brand = getCurrentBrand();
				if (brand === "aliyun") {
					return aliProvider.createBucket(name, region, storageClass, acl);
				}
				return false;
			},
			providerDeleteBucket: async ({ name, region }) => {
				const brand = getCurrentBrand();
				if (brand === "aliyun") {
					return aliProvider.deleteBucket(name, region);
				}
				return false;
			},
			providerGetDomains: async ({ bucket }) => {
				return getProvider().getDomains(bucket);
			},
			providerGetResources: async ({ bucket, prefix, marker, limit, delimiter }) => {
				return getProvider().listResources(bucket, { prefix, marker, limit, delimiter });
			},
			providerUploadFile: async ({ bucket, key, path, isOverwrite }) => {
				try {
					return await getProvider().upload(bucket, key, path, isOverwrite);
				} catch (e) {
					console.error("Upload error:", e);
					return null;
				}
			},
			uploadFileContent: async ({ bucket, key, base64 }) => {
				try {
					const { writeFileSync, unlinkSync, mkdirSync } = await import("node:fs");
					const { join } = await import("node:path");
					const tmpDir = join(Utils.paths.userData, "tmp-uploads");
					mkdirSync(tmpDir, { recursive: true });
					const tmpPath = join(tmpDir, `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`);
					writeFileSync(tmpPath, Buffer.from(base64, "base64"));
					const result = await getProvider().upload(bucket, key, tmpPath);
					try { unlinkSync(tmpPath); } catch {}
					return result;
				} catch (e) {
					console.error("Upload from content error:", e);
					return null;
				}
			},
			providerRemoveFiles: async ({ bucket, keys }) => {
				return getProvider().removeFiles(bucket, keys);
			},
			providerRenameFile: async ({ bucket, items }) => {
				return getProvider().renameFiles(bucket, items);
			},
			providerGenerateUrl: ({ domain, key, deadline, permission }) => {
				return getProvider().generateUrl(domain, key, deadline, permission);
			},
			providerFetchFile: async () => {
				return false;
			},
			providerRefreshUrls: async () => {
				return false;
			},
			providerGetBucketPermission: async ({ bucket, region }) => {
				const brand = getCurrentBrand();
				if (brand === "aliyun") {
					aliProvider.switchBucket(bucket, region);
					return aliProvider.getBucketPermission(bucket, region);
				}
				return { permission: 0, region };
			},
		},

		messages: {
			resizeWindow: ({ width, height }) => {
				mainWindow.setSize(width, height);
			},
		},
	},
});

// ============================================================
// Main window
// ============================================================

const url = await getMainViewUrl();

const mainWindow = new BrowserWindow({
	title: "云存储管理客户端",
	url,
	rpc,
	frame: {
		width: 1000,
		height: 750,
		x: 200,
		y: 100,
	},
	titleBarStyle: isMac() ? "hiddenInset" : "default",
});

// Mac: hide on close instead of quit
mainWindow.on("close", (e) => {
	// On macOS, hide window; on other platforms let it close
	// Note: Electrobun handles this differently than Electron
});

// ============================================================
// Application menu
// ============================================================

ApplicationMenu.setApplicationMenu([
	{
		submenu: [
			{ label: "关于", action: "about" },
			{ type: "separator" },
			{ role: "hide" },
			{ role: "hideOthers" },
			{ role: "showAll" },
			{ type: "separator" },
			{ label: "退出", role: "quit" },
		],
	},
	{
		label: "修改",
		submenu: [
			{ role: "undo" },
			{ role: "redo" },
			{ type: "separator" },
			{ role: "cut" },
			{ role: "copy" },
			{ role: "paste" },
			{ role: "pasteAndMatchStyle" },
			{ role: "delete" },
			{ role: "selectAll" },
		],
	},
	{
		label: "设置",
		submenu: [
			{ label: "重新加载", action: "reload", accelerator: "r" },
			{ label: "开发者工具", action: "devtools", accelerator: "i" },
		],
	},
	{
		label: "窗口",
		submenu: [
			{ role: "minimize" },
			{ role: "zoom" },
			{ role: "close" },
		],
	},
	{
		label: "帮助",
		submenu: [
			{ label: "Wiki", action: "open-wiki" },
			{ label: "Issues", action: "open-issues" },
		],
	},
]);

Electrobun.events.on("application-menu-clicked", (e) => {
	switch (e.data.action) {
		case "reload":
			mainWindow.webview.loadURL(url);
			break;
		case "devtools":
			mainWindow.webview.toggleDevTools();
			break;
		case "open-wiki":
			Utils.openExternal("https://github.com/willnewii/qiniuClient/wiki");
			break;
		case "open-issues":
			Utils.openExternal("https://github.com/willnewii/qiniuClient/issues");
			break;
		case "about":
			// TODO: show about dialog
			break;
	}
});

// ============================================================
// Global shortcut
// ============================================================

GlobalShortcut.register("CommandOrControl+Q", () => {
	Utils.quit();
});

// ============================================================
// Graceful shutdown
// ============================================================

Electrobun.events.on("before-quit", async () => {
	console.log("App shutting down...");
});

console.log("云存储管理客户端 started!");
