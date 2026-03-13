import type { RPCSchema } from "electrobun/bun";

// ============================================================
// Cloud storage types
// ============================================================

export interface ProviderKeyItem {
	uuid: string;
	key: string;
	name: string;
	access_key: string;
	secret_key: string;
	[k: string]: unknown;
}

export interface BucketInfo {
	name: string;
	permission: number;
	location?: string;
	storageClass?: string;
	creationDate?: string;
}

export interface FileItem {
	key: string;
	hash?: string;
	fsize: number;
	mimeType?: string;
	putTime?: number;
	type?: string;
	_key?: string;
	[k: string]: unknown;
}

export interface WrappedFile {
	path: string;
	name: string;
	relativePath: string;
	size: number;
	isDirectory: boolean;
}

export interface DownloadOptions {
	directory?: string;
	folder?: string;
	filename?: string;
	count?: number;
}

export interface SyncResult {
	uploads: string[];
	downloads: string[];
	deletes: string[];
}

// ============================================================
// RPC schema — Bun <-> WebView
// ============================================================

export type AppRPC = {
	bun: RPCSchema<{
		requests: {
			// Storage
			storageGet: {
				params: { key: string };
				response: unknown;
			};
			storageSet: {
				params: { key: string; value: unknown };
				response: boolean;
			};
			storageRemove: {
				params: { key: string };
				response: boolean;
			};

			// File dialogs
			chooseFolder: {
				params: { startingFolder?: string };
				response: string[] | null;
			};
			openFileDialog: {
				params: {
					canChooseFiles?: boolean;
					canChooseDirectory?: boolean;
					allowsMultipleSelection?: boolean;
					allowedFileTypes?: string;
					startingFolder?: string;
				};
				response: string[] | null;
			};

			// File operations
			readDirectory: {
				params: { paths: string[] };
				response: WrappedFile[];
			};
			downloadFile: {
				params: { url: string; options: DownloadOptions };
				response: boolean;
			};
			exportUrls: {
				params: { name: string; urls: string[] };
				response: boolean;
			};
			syncDirectory: {
				params: {
					files: FileItem[];
					type: string;
					mergeType: number;
				};
				response: SyncResult | null;
			};

			// System
			getDarkMode: {
				params: {};
				response: boolean;
			};
			showNotification: {
				params: { title: string; body?: string };
				response: boolean;
			};
			showItemInFolder: {
				params: { path: string };
				response: boolean;
			};
			openExternal: {
				params: { url: string };
				response: boolean;
			};
			getDefaultDownloadPath: {
				params: {};
				response: string;
			};
			getPlatform: {
				params: {};
				response: string;
			};

			// Provider operations (cloud storage)
			providerInit: {
				params: { brandKey: string; accessKey: string; secretKey: string };
				response: boolean;
			};
			providerGetBuckets: {
				params: {};
				response: BucketInfo[];
			};
			providerCreateBucket: {
				params: { name: string; region: string; storageClass: string; acl: string };
				response: boolean;
			};
			providerDeleteBucket: {
				params: { name: string; region: string };
				response: boolean;
			};
			providerGetDomains: {
				params: { bucket: string };
				response: string[];
			};
			providerGetResources: {
				params: {
					bucket: string;
					prefix?: string;
					marker?: string;
					limit?: number;
					delimiter?: string;
				};
				response: {
					items: FileItem[];
					marker: string;
				};
			};
			providerUploadFile: {
				params: {
					bucket: string;
					key: string;
					path: string;
					isOverwrite?: boolean;
				};
				response: { key: string } | null;
			};
			// Upload file from base64 content (for drag-drop)
			uploadFileContent: {
				params: {
					bucket: string;
					key: string;
					base64: string;
				};
				response: { key: string } | null;
			};
			providerRemoveFiles: {
				params: { bucket: string; keys: string[] };
				response: boolean;
			};
			providerRenameFile: {
				params: {
					bucket: string;
					items: Array<{ key: string; _key: string }>;
				};
				response: boolean;
			};
			providerGenerateUrl: {
				params: {
					domain: string;
					key: string;
					deadline?: number;
					permission?: number;
				};
				response: string;
			};
			providerFetchFile: {
				params: { bucket: string; path: string; key: string };
				response: boolean;
			};
			providerRefreshUrls: {
				params: { urls: string[] };
				response: boolean;
			};
			providerGetBucketPermission: {
				params: { bucket: string; region: string };
				response: { permission: number; region: string };
			};
		};
		messages: {
			resizeWindow: { width: number; height: number };
		};
	}>;
	webview: RPCSchema<{
		requests: {};
		messages: {
			downloadProgress: { progress: number };
		};
	}>;
};
