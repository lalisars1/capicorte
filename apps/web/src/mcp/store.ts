import { create } from "zustand";

interface McpState {
	/** The programs that are connected now. */
	clients: string[];
	isWorking: boolean;
}

export const useMcpStore = create<McpState>(() => ({
	clients: [],
	isWorking: false,
}));
