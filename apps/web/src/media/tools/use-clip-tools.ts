import { AudioLines, Crop, Music, Sparkles, WandSparkles } from "lucide-react";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { useEditor } from "@/editor/use-editor";
import type { MediaAsset } from "@/media/types";
import { canExtractSourceAudio } from "@/timeline/audio-separation";
import type { TimelineElement } from "@/timeline/types";
import type { AssetTool } from "./components/media-tool-dialogs";
import { autoCropAsset, useMediaToolStore } from "./store";

/** What can be done with a photo, video or sound that is on the timeline. */
export function useClipTools({
	trackId,
	element,
	asset,
}: {
	trackId?: string;
	element?: TimelineElement;
	asset: MediaAsset | null;
}): AssetTool[] {
	const editor = useEditor();
	const openTool = useMediaToolStore((state) => state.openTool);
	const setAssetsTab = useAssetsPanelStore((state) => state.setActiveTab);
	const setPropertiesTab = usePropertiesStore((state) => state.setActiveTab);
	if (!trackId || !element || !asset) return [];

	const clip = { trackId, elementId: element.id };
	const effects: AssetTool = {
		label: "Adicionar efeito",
		icon: Sparkles,
		run: () => {
			editor.selection.setSelectedElements({ elements: [clip] });
			setAssetsTab("effects");
		},
	};
	if (element.type === "image") {
		return [
			{
				label: "Cortar foto automaticamente",
				icon: WandSparkles,
				run: () => autoCropAsset({ editor, asset, clip }),
			},
			{
				label: "Cortar foto",
				icon: Crop,
				run: () => openTool({ kind: "crop", asset, clip }),
			},
			effects,
		];
	}
	const enhance: AssetTool = {
		label: "Melhorar áudio",
		icon: AudioLines,
		run: () => {
			editor.selection.setSelectedElements({ elements: [clip] });
			setPropertiesTab({ elementType: element.type, tabId: "audio" });
		},
	};
	if (element.type === "audio") return [enhance];
	if (element.type !== "video") return [];
	if (!canExtractSourceAudio(element, asset)) return [effects];
	return [
		{
			label: "Transformar em áudio",
			icon: Music,
			run: () => editor.timeline.convertVideoToAudio(clip),
		},
		enhance,
		effects,
	];
}
