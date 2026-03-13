import { create } from "zustand";

export type TaskType = "upload" | "download" | "delete";
export type TaskStatus = "waiting" | "active" | "done" | "error";

export interface TransferTask {
	id: string;
	type: TaskType;
	filename: string;
	key: string;
	status: TaskStatus;
	error?: string;
}

interface TransferState {
	tasks: TransferTask[];
	visible: boolean;
	activeTab: TaskType;
	addTask: (task: Omit<TransferTask, "id">) => string;
	updateTask: (id: string, updates: Partial<TransferTask>) => void;
	removeTask: (id: string) => void;
	clearByType: (type: TaskType, status?: TaskStatus) => void;
	setVisible: (v: boolean) => void;
	setActiveTab: (tab: TaskType) => void;
}

let nextId = 1;

export const useTransferStore = create<TransferState>((set) => ({
	tasks: [],
	visible: false,
	activeTab: "download",

	addTask: (task) => {
		const id = `task-${nextId++}`;
		set((s) => ({ tasks: [...s.tasks, { ...task, id }] }));
		return id;
	},

	updateTask: (id, updates) => {
		set((s) => ({
			tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...updates } : t)),
		}));
	},

	removeTask: (id) => {
		set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
	},

	clearByType: (type, status) => {
		set((s) => ({
			tasks: s.tasks.filter(
				(t) => t.type !== type || (status && t.status !== status),
			),
		}));
	},

	setVisible: (visible) => set({ visible }),
	setActiveTab: (activeTab) => set({ activeTab }),
}));
