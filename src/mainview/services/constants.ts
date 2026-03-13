export const DELIMITER = "/";

export const Key = {
	filter: "__filter__",
	app_setup: "__app__setup__",
	app_switch: "__app__switch__",
	app_logout: "__app__logout__",
	configuration: "configuration",
} as const;

export const PageName = {
	login: "login",
	main: "main",
	bucketPage: "bucketPage",
	setup: "setup",
	about: "about",
} as const;

export const URL = {
	github: "https://github.com/willnewii/qiniuClient",
	issue: "https://github.com/willnewii/qiniuClient/issues",
	releases:
		"https://api.github.com/repos/willnewii/qiniuClient/releases/latest",
} as const;

export const CopyType = {
	URL: "url",
	MARKDOWN: "markdown",
} as const;

export const UploadType = {
	UPLOAD: "upload",
	FETCH: "fetch",
} as const;

export const FileType = {
	folder: "F",
} as const;

export const ActionType = {
	download: "download",
	upload: "upload",
	rename: "rename",
	remove: "remove",
	refreshUrls: "refreshUrls",
} as const;

export const DBAction = {
	create: "C",
	retrieve: "R",
	update: "U",
	delete: "D",
	rename: "rename",
} as const;

/**
 * 同步模式:
 * normal: 双向同步
 * coverCloud: 以本地为基准，云端多余文件会被删除
 * coverLocal: 以云为基准，本地多余文件会被删除
 */
export const MergeType = {
	normal: 0,
	coverCloud: 1,
	coverLocal: 2,
} as const;
