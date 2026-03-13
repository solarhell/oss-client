import { readdirSync, statSync } from "node:fs";
import { join, relative, basename } from "node:path";
import type { WrappedFile } from "../shared/types";

/**
 * Recursively walk directories and normalize file paths for upload.
 * Replaces the old klaw-sync based wrapperFiles.
 */
export function wrapperFiles(paths: string[]): WrappedFile[] {
	const results: WrappedFile[] = [];

	for (const p of paths) {
		const stat = statSync(p);
		if (stat.isDirectory()) {
			walkDir(p, p, results);
		} else {
			results.push({
				path: p,
				name: basename(p),
				relativePath: basename(p),
				size: stat.size,
				isDirectory: false,
			});
		}
	}

	return results;
}

function walkDir(root: string, dir: string, results: WrappedFile[]) {
	const entries = readdirSync(dir);
	for (const entry of entries) {
		const fullPath = join(dir, entry);
		const stat = statSync(fullPath);
		const rel = relative(root, fullPath);

		if (stat.isDirectory()) {
			walkDir(root, fullPath, results);
		} else {
			results.push({
				path: fullPath,
				name: entry,
				relativePath: rel,
				size: stat.size,
				isDirectory: false,
			});
		}
	}
}

export function isMac(): boolean {
	return process.platform === "darwin";
}

export function isWin(): boolean {
	return process.platform === "win32";
}

export function isLinux(): boolean {
	return process.platform === "linux";
}
