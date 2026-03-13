import brand from "../provider/brand";

export function formatDate(timestamp: number): string {
	if (!timestamp) return "";
	const ms = timestamp > 1e15 ? Math.floor(timestamp / 10000) : timestamp;
	const d = new Date(ms);
	return d.toLocaleString("zh-CN", {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hour12: false,
	});
}

export function formatFileSize(size: number): string {
	if (size === 0) return "0 B";
	const units = ["B", "KB", "MB", "GB", "TB"];
	const i = Math.floor(Math.log(size) / Math.log(1024));
	const val = size / Math.pow(1024, i);
	// Show 1 decimal for values < 10, no decimal otherwise
	return `${val < 10 ? val.toFixed(1) : Math.round(val)} ${units[i]}`;
}

export function getFileNameByUrl(url: string): string {
	if (!url) return "";
	const parts = url.split("/");
	return decodeURIComponent(parts[parts.length - 1] || "");
}

export function getPostfix(key: string): string {
	if (!key) return "";
	const parts = key.split("/");
	return parts[parts.length - 1] || "";
}

export function isImage(name: string): boolean {
	return /\.(jpg|jpeg|png|gif|bmp|webp|svg|ico|tiff?)$/i.test(name);
}

export function copyToClipboard(text: string): void {
	navigator.clipboard.writeText(text);
}

/**
 * Convert different provider's object metadata to a unified format
 */
export function convertMeta(
	item: Record<string, unknown>,
	brandKey: string,
): Record<string, unknown> {
	switch (brandKey) {
		case brand.aliyun?.key:
			item.key = item.name;
			item.fsize = Number.parseInt(String(item.size));
			item.putTime = new Date(item.lastModified as string).getTime();
			item.ETag = item.etag;
			break;
	}

	item.displayName = getPostfix(item.key as string);
	return item;
}
