import { create } from "zustand";
import { rpcRequest } from "../services/rpc-client";

const STORAGE_KEY = "__app__setup__";

interface SetupState {
	paging: boolean;
	showType: "list" | "grid";
	copyType: "url" | "markdown";
	deleteNoAsk: boolean;
	downloaddir: string;
	privatebucket: string[];
	expiresTime: number;
	customeDomains: Record<string, string>;
	imagestyle: string;
	theme: string;

	load: () => Promise<void>;
	save: () => Promise<void>;
	update: <K extends keyof SetupState>(key: K, value: SetupState[K]) => void;
}

export const useSetupStore = create<SetupState>((set, get) => ({
	paging: false,
	showType: "list",
	copyType: "url",
	deleteNoAsk: false,
	downloaddir: "",
	privatebucket: [],
	expiresTime: 3600,
	customeDomains: {},
	imagestyle: "",
	theme: "light",

	load: async () => {
		const data = (await rpcRequest.storageGet({ key: STORAGE_KEY })) as Record<
			string,
			unknown
		>;
		if (data && Object.keys(data).length > 0) {
			set(data as Partial<SetupState>);
		}
	},

	save: async () => {
		const { load, save, update, ...values } = get();
		await rpcRequest.storageSet({ key: STORAGE_KEY, value: values });
	},

	update: (key, value) => {
		set({ [key]: value } as Partial<SetupState>);
		// Auto-persist
		const { load, save, update, ...values } = get();
		rpcRequest.storageSet({
			key: STORAGE_KEY,
			value: { ...values, [key]: value },
		});
	},
}));
