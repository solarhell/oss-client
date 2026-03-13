import * as aliProvider from "./ali-provider";
import type { BucketInfo, FileItem } from "../../shared/types";

type Provider = {
	init: (accessKey: string, secretKey: string) => void;
	getBuckets: () => Promise<BucketInfo[]>;
	getDomains: (bucket: string) => Promise<string[]>;
	listResources: (
		bucket: string,
		options: {
			prefix?: string;
			marker?: string;
			limit?: number;
			delimiter?: string;
		},
	) => Promise<{ items: FileItem[]; marker: string }>;
	upload: (
		bucket: string,
		key: string,
		filePath: string,
		isOverwrite?: boolean,
	) => Promise<{ key: string }>;
	removeFiles: (bucket: string, keys: string[]) => Promise<boolean>;
	renameFiles: (
		bucket: string,
		items: Array<{ key: string; _key: string }>,
	) => Promise<boolean>;
	generateUrl: (
		domain: string,
		key: string,
		deadline?: number,
		permission?: number,
	) => string;
};

const providers: Record<string, Provider> = {
	aliyun: aliProvider as Provider,
};

let currentBrand = "";

export function getCurrentBrand(): string {
	return currentBrand;
}

export function getProvider(brandKey?: string): Provider {
	const key = brandKey || currentBrand;
	const provider = providers[key];
	if (!provider) throw new Error(`Unknown provider: ${key}`);
	return provider;
}

export function initProvider(
	brandKey: string,
	accessKey: string,
	secretKey: string,
): boolean {
	const provider = getProvider(brandKey);
	provider.init(accessKey, secretKey);
	currentBrand = brandKey;
	return true;
}

export { aliProvider };
