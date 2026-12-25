"use client";

import {
	AudioLines,
	Crop,
	type LucideIcon,
	Music,
	WandSparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { Dialog } from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import type { MediaAsset } from "@/media/types";
import { useSelection } from "@/selection";
import {
	autoCropAsset,
	extractAudioFromAsset,
	useMediaToolStore,
} from "../store";
import { CropDialogContent } from "./crop-dialog";
import { EnhanceDialogContent } from "./enhance-dialog";
import { RecordDialogContent } from "./record-dialog";

export function MediaToolDialogs() {
	const { tool, closeTool } = useMediaToolStore();

	return (
		<Dialog open={tool !== null} onOpenChange={(open) => !open && closeTool()}>
			{tool?.kind === "crop" && (
				<CropDialogContent
					asset={tool.asset}
					clip={tool.clip}
					onClose={closeTool}
				/>
			)}
			{tool?.kind === "enhance" && (
				<EnhanceDialogContent asset={tool.asset} onClose={closeTool} />
			)}
			{tool?.kind === "record" && <RecordDialogContent onClose={closeTool} />}
		</Dialog>
	);
}

export interface AssetTool {
	label: string;
	icon: LucideIcon;
	run: () => void;
}

function useAssetTools({ asset }: { asset: MediaAsset | null }): AssetTool[] {
	const editor = useEditor();
	const openTool = useMediaToolStore((state) => state.openTool);
	if (!asset) return [];
	if (asset.type === "image") {
		return [
			{
				label: "Cortar automático",
				icon: WandSparkles,
				run: () => autoCropAsset({ editor, asset }),
			},
			{ label: "Cortar", icon: Crop, run: () => openTool({ kind: "crop", asset }) },
		];
	}
	const enhance: AssetTool = {
		label: "Melhorar áudio",
		icon: AudioLines,
		run: () => openTool({ kind: "enhance", asset }),
	};
	if (asset.type === "audio") return [enhance];
	if (asset.hasAudio === false) return [];
	return [
		{
			label: "Extrair áudio",
			icon: Music,
			run: () => extractAudioFromAsset({ editor, asset }),
		},
		enhance,
	];
}

export function MediaToolMenuItems({ asset }: { asset: MediaAsset }) {
	const tools = useAssetTools({ asset });
	return tools.map(({ label, run }) => (
		<ContextMenuItem key={label} onClick={run}>
			{label}
		</ContextMenuItem>
	));
}

/** Shows what can be done with the selected asset, above the asset list. */
export function SelectedAssetTools({ items }: { items: MediaAsset[] }) {
	const { selectedIds } = useSelection();
	const asset =
		selectedIds.length === 1
			? (items.find((item) => item.id === selectedIds[0]) ?? null)
			: null;
	const tools = useAssetTools({ asset });
	if (tools.length === 0) return null;

	return (
		<div className="bg-background sticky top-0 z-10 flex flex-wrap gap-1.5 pb-2">
			{tools.map(({ label, icon: Icon, run }) => (
				<Button
					key={label}
					variant="secondary"
					size="sm"
					onMouseDown={(event) => event.stopPropagation()}
					onClick={(event) => {
						// The surface behind would drop the selection
						event.stopPropagation();
						run();
					}}
				>
					<Icon />
					{label}
				</Button>
			))}
		</div>
	);
}
