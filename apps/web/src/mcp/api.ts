/** What the desktop app does for the MCP tools, see src-tauri/src/mcp/mod.rs. */

export interface McpStatus {
	enabled: boolean;
	/** The only folders whose media an AI can list and import. */
	folders: string[];
	suggestions: { name: string; path: string }[];
	executable: string;
	clients: string[];
}

export type McpMessage =
	| { kind: "call"; id: number; tool: string; arguments: unknown }
	| { kind: "clients"; names: string[] };

export type McpContent =
	| { type: "text"; text: string }
	| { type: "image"; data: string; mimeType: string };

export interface McpAnswer {
	content: McpContent[];
	isError?: boolean;
}

function getCore() {
	const core = window.__TAURI__?.core;
	if (!core) throw new Error("not in the desktop app");
	return core;
}

export const mcpApi = {
	getStatus: () => getCore().invoke<McpStatus>("mcp_status"),
	listen: ({ onMessage }: { onMessage: (message: McpMessage) => void }) => {
		const channel = new (getCore().Channel)<McpMessage>();
		channel.onmessage = onMessage;
		return getCore().invoke<void>("mcp_listen", { channel });
	},
	answer: ({ id, answer }: { id: number; answer: McpAnswer }) =>
		getCore().invoke<void>("mcp_answer", { id, answer }),
	enable: ({ enabled }: { enabled: boolean }) =>
		getCore().invoke<void>("mcp_enable", { enabled }),
	allowFolder: ({ path }: { path: string }) =>
		getCore().invoke<void>("mcp_allow_folder", { path }),
	forgetFolder: ({ path }: { path: string }) =>
		getCore().invoke<void>("mcp_forget_folder", { path }),
	findFiles: ({ folder, search }: { folder?: string; search: string }) =>
		getCore().invoke<{ path: string; size: number }[]>("mcp_files", {
			folder: folder ?? null,
			search,
		}),
	/** In parts, so that the browser can keep a long video on the disk. */
	read: async ({ path }: { path: string }): Promise<Blob> => {
		const parts: Blob[] = [];
		for (let offset = 0; ; ) {
			const bytes = await getCore().invoke<ArrayBuffer>("mcp_read", {
				path,
				offset,
			});
			if (bytes.byteLength === 0) return new Blob(parts);
			parts.push(new Blob([bytes]));
			offset += bytes.byteLength;
		}
	},
};
