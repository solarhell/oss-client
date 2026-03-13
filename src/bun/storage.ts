import { Utils } from "electrobun/bun";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const storageDir = join(Utils.paths.userData, "storage");

function ensureDir() {
	if (!existsSync(storageDir)) {
		mkdirSync(storageDir, { recursive: true });
	}
}

function filePath(key: string): string {
	return join(storageDir, `${key}.json`);
}

export function get(key: string): unknown {
	const p = filePath(key);
	if (!existsSync(p)) return {};
	try {
		return JSON.parse(readFileSync(p, "utf-8"));
	} catch {
		return {};
	}
}

export function set(key: string, value: unknown): boolean {
	ensureDir();
	try {
		writeFileSync(filePath(key), JSON.stringify(value, null, 2), "utf-8");
		return true;
	} catch (e) {
		console.error(`storage.set error [${key}]:`, e);
		return false;
	}
}

export function remove(key: string): boolean {
	const p = filePath(key);
	if (!existsSync(p)) return true;
	try {
		unlinkSync(p);
		return true;
	} catch (e) {
		console.error(`storage.remove error [${key}]:`, e);
		return false;
	}
}
