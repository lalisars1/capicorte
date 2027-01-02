import { toast } from "sonner";
import {
	getExportsLabel,
	refreshFolders,
	useFoldersStore,
} from "@/folders/store";
import { isLinux } from "@/site/desktop";
import { downloadBuffer, type ExportFormat, getExportMimeType } from ".";

const CHUNK_BYTES = 16 * 1024 * 1024;

/** Resolves to the name of the saved file, or null if that did not work. */
async function saveInVideos({
	buffer,
	name,
	format,
}: {
	buffer: ArrayBuffer;
	name: string;
	format: ExportFormat;
}): Promise<string | null> {
	const core = window.__TAURI__?.core;
	if (!core) return null;
	let hasStarted = false;
	try {
		await core.invoke("export_start", { name, extension: format });
		hasStarted = true;
		for (let offset = 0; offset < buffer.byteLength; offset += CHUNK_BYTES) {
			const size = Math.min(CHUNK_BYTES, buffer.byteLength - offset);
			await core.invoke("export_write", new Uint8Array(buffer, offset, size));
		}
		return await core.invoke<string>("export_finish");
	} catch (error) {
		console.warn("Could not save in the videos folder:", error);
		if (hasStarted) await core.invoke("export_cancel").catch(() => {});
		return null;
	}
}

/** Resolves to where the video is, as the user would call it. */
export async function saveExportedVideo({
	buffer,
	name,
	format,
}: {
	buffer: ArrayBuffer;
	name: string;
	format: ExportFormat;
}): Promise<string> {
	await refreshFolders();
	const savedName = await saveInVideos({ buffer, name, format });
	if (savedName) {
		const folder = getExportsLabel(useFoldersStore.getState());
		toast.success("Vídeo exportado", {
			description: `${savedName} está em ${folder}`,
			duration: 12_000,
			action: {
				label: "Abrir pasta",
				onClick: () => void window.__TAURI__?.core.invoke("export_show"),
			},
		});
		return `${folder}${isLinux() ? "/" : "\\"}${savedName}`;
	}
	downloadBuffer({
		buffer,
		filename: `${name}.${format}`,
		mimeType: getExportMimeType({ format }),
	});
	toast.success("Vídeo exportado", {
		description: window.__TAURI__
			? "Não deu para salvar na pasta escolhida. Ele está em Downloads."
			: "Ele está na pasta Downloads",
	});
	return "Downloads";
}
