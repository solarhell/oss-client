import { create } from "zustand";
import type { BucketInfo } from "../../shared/types";

interface AppState {
	bucketsInfo: BucketInfo[];
	currentBrand: string;
	selectedBucket: string;

	setBucketsInfo: (buckets: BucketInfo[]) => void;
	updateBucketInfo: (name: string, updates: Partial<BucketInfo>) => void;
	setCurrentBrand: (brand: string) => void;
	setSelectedBucket: (bucket: string) => void;
}

export const useAppStore = create<AppState>((set) => ({
	bucketsInfo: [],
	currentBrand: "",
	selectedBucket: "",

	setBucketsInfo: (buckets) => set({ bucketsInfo: buckets }),

	updateBucketInfo: (name, updates) =>
		set((state) => ({
			bucketsInfo: state.bucketsInfo.map((b) =>
				b.name === name ? { ...b, ...updates } : b,
			),
		})),

	setCurrentBrand: (brand) => set({ currentBrand: brand }),

	setSelectedBucket: (bucket) => set({ selectedBucket: bucket }),
}));
