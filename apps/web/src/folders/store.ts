import { toast } from "sonner";
import { create } from "zustand";
import { isLinux } from "@/site/desktop";

interface FoldersStatus {
	/** Null for the usual folder. */
	exports: string | null;
	projects: string | null;
	/** Copies from before the projects moved. */
	previous: Array<{ path: string; bytes: number }>;
}

/** The way systems in Portuguese show the folder. */
const DEFAULT_EXPORTS_LABEL = isLinux()
	? "Vídeos/Capicorte"
	: "Vídeos\\Capicorte";

export const useFoldersStore = create<{ status: FoldersStatus | null }>()(
	() => ({ status: null }),
);

export function invokeFolders<T = void>(
	command: string,
	args?: Record<string, unknown>,
): Promise<T> {
	const core = window.__TAURI__?.core;
	if (!core) return Promise.reject(new Error("not in the app"));
	return core.invoke<T>(`folders_${command}`, args);
}

export async function refreshFolders(): Promise<void> {
	try {
		useFoldersStore.setState({
			status: await invokeFolders<FoldersStatus>("status"),
		});
	} catch (error) {
		console.warn("Could not read the folders:", error);
	}
}

export function getExportsLabel({
	status,
}: {
	status: FoldersStatus | null;
}): string {
	return status?.exports ?? DEFAULT_EXPORTS_LABEL;
}

/** Null if the user gave up. */
export function pickFolder({
	title,
}: {
	title: string;
}): Promise<string | null> {
	return invokeFolders<string | null>("pick", { title });
}

export async function changeExportsFolder({
	useDefault = false,
}: {
	useDefault?: boolean;
} = {}): Promise<void> {
	try {
		if (!useDefault) {
			const folder = await pickFolder({ title: "Onde salvar os vídeos" });
			if (!folder) return;
		}
		await invokeFolders("set_exports", { useDefault });
	} catch (error) {
		toast.error("Não foi possível usar esta pasta", {
			description:
				String(error) === "read-only"
					? "O Windows não deixa o Capicorte gravar nela. Escolha outra."
					: undefined,
		});
	}
	await refreshFolders();
}
