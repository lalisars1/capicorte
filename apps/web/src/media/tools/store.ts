import { toast } from "sonner";
import { create } from "zustand";
import type { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import type { MediaAsset } from "@/media/types";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { mediaTimeFromSeconds } from "@/wasm";
import { extractAudioFile } from "./audio-files";

export type MediaTool =
	| { kind: "crop"; asset: MediaAsset }
	| { kind: "enhance"; asset: MediaAsset }
	| { kind: "record" };

export const useMediaToolStore = create<{
	tool: MediaTool | null;
	openTool: (tool: MediaTool) => void;
	closeTool: () => void;
}>()((set) => ({
	tool: null,
	openTool: (tool) => set({ tool }),
	closeTool: () => set({ tool: null }),
}));

/** Adds a file made by one of the tools to the project's assets. */
export async function addFileToProject({
	editor,
	file,
}: {
	editor: EditorCore;
	file: File;
}): Promise<MediaAsset> {
	const [processed] = await processMediaAssets({ files: [file] });
	const asset =
		processed &&
		(await editor.media.addMediaAsset({
			projectId: editor.project.getActive().metadata.id,
			asset: processed,
		}));
	if (!asset) throw new Error("Não foi possível adicionar o novo arquivo");
	return asset;
}

export function addAssetToTimeline({
	editor,
	asset,
}: {
	editor: EditorCore;
	asset: MediaAsset;
}): void {
	editor.timeline.insertElement({
		element: buildElementFromMedia({
			mediaId: asset.id,
			mediaType: asset.type,
			name: asset.name,
			duration:
				asset.duration != null
					? mediaTimeFromSeconds({ seconds: asset.duration })
					: DEFAULT_NEW_ELEMENT_DURATION,
			startTime: editor.playback.getCurrentTime(),
		}),
		placement: { mode: "auto" },
	});
}

export function extractAudioFromAsset({
	editor,
	asset,
}: {
	editor: EditorCore;
	asset: MediaAsset;
}): void {
	toast.promise(
		extractAudioFile({ file: asset.file, name: asset.name }).then((file) =>
			addFileToProject({ editor, file }),
		),
		{
			loading: `Extraindo áudio de ${asset.name}...`,
			success: (audio) => `${audio.name} foi para os seus arquivos`,
			error: (error) =>
				error instanceof Error ? error.message : "Não foi possível extrair o áudio",
		},
	);
}
