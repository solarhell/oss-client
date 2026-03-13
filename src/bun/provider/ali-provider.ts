import OSS from "ali-oss";
import type { BucketInfo, FileItem } from "../../shared/types";

let client: OSS | null = null;
let accessKeyId = "";
let accessKeySecret = "";

export function init(accessKey: string, secretKey: string) {
	accessKeyId = accessKey;
	accessKeySecret = secretKey;
	client = new OSS({ accessKeyId, accessKeySecret });
}

function getClient(): OSS {
	if (!client) throw new Error("ali-oss not initialized");
	return client;
}

export async function getBuckets(): Promise<BucketInfo[]> {
	const result = await getClient().listBuckets({});
	return (result.buckets || []).map((b: any) => ({
		name: b.name,
		permission: 0,
		location: b.region,
		storageClass: b.storageClass,
		creationDate: b.creationDate,
	}));
}

export async function createBucket(
	name: string,
	region: string,
	storageClass: string,
	acl: string,
): Promise<boolean> {
	const c = new OSS({ accessKeyId, accessKeySecret, region });
	await c.putBucket(name, { storageClass, acl } as any);
	return true;
}

export async function deleteBucket(
	name: string,
	region: string,
): Promise<boolean> {
	const c = new OSS({ accessKeyId, accessKeySecret, region, bucket: name });
	await c.deleteBucket(name);
	return true;
}

export async function getBucketPermission(
	bucket: string,
	region: string,
): Promise<{ permission: number; region: string }> {
	// Use a temporary client so parallel calls don't clobber the global one
	const c = new OSS({
		accessKeyId,
		accessKeySecret,
		region,
		bucket,
	});

	const res = await c.getBucketInfo(bucket);
	const info = (res as any).bucket;
	const permission =
		info.AccessControlList?.Grant === "private" ? 1 : 0;
	return { permission, region };
}

/** Set the global client to the given bucket/region for subsequent operations */
export function switchBucket(bucket: string, region: string) {
	client = new OSS({
		accessKeyId,
		accessKeySecret,
		region,
		bucket,
	});
}

export async function getDomains(_bucket: string): Promise<string[]> {
	// ali-oss SDK doesn't have a domains API
	return [];
}

export async function listResources(
	bucket: string,
	options: {
		prefix?: string;
		marker?: string;
		limit?: number;
		delimiter?: string;
	},
): Promise<{ items: FileItem[]; marker: string }> {
	const c = getClient();
	c.useBucket(bucket);

	const params: Record<string, unknown> = {
		"max-keys": options.limit || 1000,
	};
	if (options.prefix) params.prefix = options.prefix;
	if (options.marker) params.marker = options.marker;
	if (options.delimiter) params.delimiter = options.delimiter;

	const data = await c.list(params, {});
	const items: FileItem[] = [];

	if (data.objects) {
		for (const obj of data.objects) {
			if (Number.parseInt(String(obj.size)) === 0) continue;
			items.push({
				key: obj.name,
				fsize: Number.parseInt(String(obj.size)),
				putTime: new Date(obj.lastModified).getTime(),
				hash: obj.etag,
			});
		}
	}

	if (data.prefixes) {
		for (const prefix of data.prefixes) {
			items.push({
				key: prefix.substring(0, prefix.length - 1),
				fsize: 0,
				type: "F",
			});
		}
	}

	return { items, marker: data.nextMarker || "" };
}

export async function upload(
	bucket: string,
	key: string,
	filePath: string,
): Promise<{ key: string }> {
	const c = getClient();
	c.useBucket(bucket);
	await c.put(key, filePath);
	return { key };
}

export async function removeFiles(
	bucket: string,
	keys: string[],
): Promise<boolean> {
	const c = getClient();
	c.useBucket(bucket);
	await c.deleteMulti(keys);
	return true;
}

export async function renameFiles(
	bucket: string,
	items: Array<{ key: string; _key: string }>,
): Promise<boolean> {
	const c = getClient();
	c.useBucket(bucket);
	for (const file of items) {
		await c.copy(file._key, file.key);
		await c.delete(file.key);
	}
	return true;
}

export function generateUrl(
	_domain: string,
	key: string,
	deadline?: number,
	permission?: number,
): string {
	const c = getClient();
	let url: string;
	if (permission === 1 && deadline) {
		url = c.signatureUrl(key, { expires: deadline });
	} else {
		url = c.generateObjectUrl(key);
	}
	return url.replace(/^http:\/\//, "https://");
}
