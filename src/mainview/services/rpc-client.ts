import { Electroview } from "electrobun/view";
import type { AppRPC } from "../../shared/types";

const rpc = Electroview.defineRPC<AppRPC>({
	handlers: {
		requests: {},
		messages: {
			downloadProgress: ({ progress }) => {
				window.dispatchEvent(
					new CustomEvent("download-progress", { detail: { progress } }),
				);
			},
		},
	},
});

const electroview = new Electroview({ rpc });

export default electroview;
export { rpc };

// ============================================================
// Convenience wrappers
// ============================================================

export const rpcRequest = electroview.rpc.request;
export const rpcSend = electroview.rpc.send;
