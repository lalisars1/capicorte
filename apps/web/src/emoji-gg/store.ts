import { toast } from "sonner";
import { create } from "zustand";
import { EditorCore } from "@/core";
import { addFileToProject } from "@/media/tools/store";
import type { MediaAsset } from "@/media/types";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { type Emoji, fetchEmojiImage, fetchEmojis } from "./api";
import { getCredit } from "./search";

/** Of the shorter side of the video: most of them are only 128 pixels wide. */
const SIZE_IN_VIDEO = 0.25;

interface EmojiGgState {
	emojis: Emoji[] | null;
	isLoading: boolean;
	hasFailed: boolean;
	category: number | null;
	isFreeOnly: boolean;
	addingId: number | null;
	load: () => Promise<void>;
	setCategory: (category: number | null) => void;
	setIsFreeOnly: (isFreeOnly: boolean) => void;
	add: (emoji: Emoji) => Promise<void>;
}

/** The scale that gives an image the normal size of an emoji. */
export function getEmojiScale({
	image,
	canvas,
}: {
	image: { width: number; height: number };
	canvas: { width: number; height: number };
}): number {
	const fit = Math.min(
		canvas.width / image.width,
		canvas.height / image.height,
	);
	const size = Math.min(canvas.width, canvas.height) * SIZE_IN_VIDEO;
	const scale = size / (Math.max(image.width, image.height) * fit);
	return Math.round(scale * 1000) / 1000;
}

function addToTimeline({
	editor,
	emoji,
	asset,
}: {
	editor: EditorCore;
	emoji: Emoji;
	asset: MediaAsset;
}): void {
	const element = buildElementFromMedia({
		mediaId: asset.id,
		mediaType: asset.type,
		name: emoji.title,
		duration: DEFAULT_NEW_ELEMENT_DURATION,
		startTime: editor.playback.getCurrentTime(),
	});
	if (asset.width && asset.height) {
		const scale = getEmojiScale({
			image: { width: asset.width, height: asset.height },
			canvas: editor.project.getActive().settings.canvasSize,
		});
		element.params = {
			...element.params,
			"transform.scaleX": scale,
			"transform.scaleY": scale,
		};
	}
	editor.timeline.insertElement({
		element,
		placement: { mode: "auto" },
		isOverlay: true,
	});
}

async function copyCredit({ emoji }: { emoji: Emoji }) {
	try {
		await navigator.clipboard.writeText(getCredit({ emoji }));
		toast.success("Crédito copiado");
	} catch {
		toast.error("Não foi possível copiar", {
			description: getCredit({ emoji }),
		});
	}
}

export const useEmojiGgStore = create<EmojiGgState>()((set, get) => ({
	emojis: null,
	isLoading: false,
	hasFailed: false,
	category: null,
	isFreeOnly: false,
	addingId: null,
	load: async () => {
		if (get().emojis || get().isLoading) return;
		set({ isLoading: true, hasFailed: false });
		try {
			set({ emojis: await fetchEmojis() });
		} catch (error) {
			console.warn("emoji.gg:", error);
			set({ hasFailed: true });
		} finally {
			set({ isLoading: false });
		}
	},
	setCategory: (category) => set({ category }),
	setIsFreeOnly: (isFreeOnly) => set({ isFreeOnly }),
	add: async (emoji) => {
		if (get().addingId !== null) return;
		const editor = EditorCore.getInstance();
		const getProjectId = () => editor.project.getActiveOrNull()?.metadata.id;
		const projectId = getProjectId();
		if (!projectId) return;
		set({ addingId: emoji.id });
		try {
			// The file says where it came from, and is not downloaded twice
			const name = `${emoji.title.replace(/[\\/:*?"<>|\s]+/g, " ").trim()} (emoji.gg ${emoji.id}).png`;
			let asset = editor.media.getAssets().find((each) => each.name === name);
			if (!asset) {
				const blob = await fetchEmojiImage({ emoji });
				if (getProjectId() !== projectId) return;
				asset = await addFileToProject({
					editor,
					file: new File([blob], name, { type: blob.type }),
				});
			}
			if (getProjectId() !== projectId) return;
			addToTimeline({ editor, emoji, asset });
			if (emoji.license === "cc-by") {
				toast.info("Este emoji pede crédito ao autor", {
					description: "Cole o crédito na descrição do seu vídeo.",
					action: {
						label: "Copiar crédito",
						onClick: () => void copyCredit({ emoji }),
					},
				});
			}
		} catch (error) {
			console.warn("emoji.gg:", error);
			toast.error("Não foi possível baixar este emoji", {
				description: "Veja se a internet está funcionando.",
			});
		} finally {
			set({ addingId: null });
		}
	},
}));
