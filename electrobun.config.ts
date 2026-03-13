import type { ElectrobunConfig } from "electrobun";

export default {
	app: {
		name: "oss-client",
		identifier: "com.willnewii.ossclient",
		version: "0.1.0",
	},
	build: {
		bun: {
			external: ["proxy-agent"],
		},
		// Vite builds to dist/, we copy from there
		copy: {
			"dist/index.html": "views/mainview/index.html",
			"dist/assets": "views/mainview/assets",
		},
		// Ignore Vite output in watch mode — HMR handles view rebuilds separately
		watchIgnore: ["dist/**"],
		mac: {
			bundleCEF: false,
		},
		linux: {
			bundleCEF: false,
		},
		win: {
			bundleCEF: false,
		},
	},
} satisfies ElectrobunConfig;
