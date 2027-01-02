import type { EditorCore } from "@/core";
import { readVideoFile } from "@/media/mediabunny";
import type { MediaAsset } from "@/media/types";
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { storageService } from "@/services/storage/service";
import type { CreateTimelineElement, TimelineElement, TScene } from "@/timeline";
import {
	MAX_OVERLAY_BYTES,
	MAX_OVERLAY_SECONDS,
	type RecipeOverlay,
} from "./overlay";
import type { TransitionRecipe } from "./recipe";

/** The files of the transitions of the user, apart from those of projects. */
const adapter = new IndexedDBAdapter<{ id: string; file: File }>({
	dbName: "capicorte-transition-files",
	storeName: "files",
});

const ASSET_PREFIX = "transition-";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
export const OVERLAY_ACCEPT = [...IMAGE_TYPES, ...VIDEO_TYPES].join(",");

/** Projects keep these files next to their media, where no list shows them. */
export function getTransitionAssetId({ fileId }: { fileId: string }): string {
	return `${ASSET_PREFIX}${fileId}`;
}

export async function getFileId({ file }: { file: Blob }): Promise<string> {
	const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
	return [...new Uint8Array(hash)]
		.slice(0, 16)
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

/** Of a file, it is the message that the user sees. */
export class OverlayFileError extends Error {}

async function readImage({ file }: { file: File }) {
	const bitmap = await createImageBitmap(file);
	const { width, height } = bitmap;
	// Small enough to read fast, and enough to find an empty border
	const probe = new OffscreenCanvas(32, 32);
	const ctx = probe.getContext("2d");
	ctx?.drawImage(bitmap, 0, 0, 32, 32);
	bitmap.close();
	const pixels = ctx?.getImageData(0, 0, 32, 32).data ?? [];
	const isSeeThrough = pixels.some(
		(value, index) => index % 4 === 3 && value < 128,
	);
	return { width, height, isSeeThrough };
}

/** Reads a file that the user picked, with values to start from. */
export async function readOverlayFile({
	file,
}: {
	file: File;
}): Promise<RecipeOverlay> {
	const isImage = IMAGE_TYPES.includes(file.type);
	if (!isImage && !VIDEO_TYPES.includes(file.type)) {
		throw new OverlayFileError("Use uma foto PNG, JPG, WebP ou GIF, ou um vídeo MP4, WebM ou MOV");
	}
	if (file.size > MAX_OVERLAY_BYTES) {
		throw new OverlayFileError("O arquivo passa de 50 MB");
	}
	const base = {
		name: file.name,
		isSoundOn: true,
		volume: 1,
		background: "keep",
		x: 0,
		y: 0,
		swapAt: 0.5,
	} as const;

	if (isImage) {
		const { width, height, isSeeThrough } = await readImage({ file }).catch(
			() => {
				throw new OverlayFileError("Não foi possível abrir essa foto");
			},
		);
		return {
			...base,
			fileId: await getFileId({ file }),
			kind: "image",
			width,
			height,
			duration: 0,
			hasSound: false,
			// A logo usually has no background, and a photo fills the canvas
			size: isSeeThrough ? 0.6 : 1,
			entrance: isSeeThrough ? "grow" : "slide",
		};
	}

	const video = await readVideoFile({ file }).catch(() => null);
	if (!video?.canDecode) {
		throw new OverlayFileError("Não foi possível abrir esse vídeo");
	}
	// The last frame may end a little after
	if (video.duration > MAX_OVERLAY_SECONDS + 0.1) {
		throw new OverlayFileError("O vídeo passa de 10 segundos. Corte antes e escolha de novo");
	}
	return {
		...base,
		fileId: await getFileId({ file }),
		kind: "video",
		width: video.width,
		height: video.height,
		duration: Math.min(video.duration, MAX_OVERLAY_SECONDS),
		hasSound: video.hasAudio,
		size: 1,
		entrance: "none",
	};
}

const recent = new Map<string, Promise<File | null>>();

/** The file of a transition of the user, or null if it is not here. */
export function getLibraryFile({
	fileId,
}: {
	fileId: string;
}): Promise<File | null> {
	const existing = recent.get(fileId);
	if (existing) return existing;
	const found = adapter.get(fileId).then(
		(item) => {
			if (!item) recent.delete(fileId);
			return item?.file ?? null;
		},
		(error) => {
			console.error("Could not read the file of a transition:", error);
			recent.delete(fileId);
			return null;
		},
	);
	recent.set(fileId, found);
	return found;
}

export async function saveLibraryFile({
	fileId,
	file,
}: {
	fileId: string;
	file: File;
}): Promise<void> {
	if (await getLibraryFile({ fileId })) return;
	const { canStore } = await storageService.canStoreFile({ size: file.size });
	if (!canStore) throw new Error("space");
	await adapter.set({ key: fileId, value: { id: fileId, file } });
	recent.set(fileId, Promise.resolve(file));
}

/** Done when the app starts, when nothing can be undone any more. */
export async function removeUnusedLibraryFiles({
	recipes,
}: {
	recipes: TransitionRecipe[];
}): Promise<void> {
	const used = new Set(recipes.map(({ overlay }) => overlay?.fileId));
	for (const id of await adapter.list()) {
		if (used.has(id)) continue;
		await adapter.remove(id);
		recent.delete(id);
	}
}

/** Looks in the open project too, which may come from someone else. */
export async function findOverlayFile({
	editor,
	fileId,
}: {
	editor: EditorCore;
	fileId: string;
}): Promise<File | null> {
	const id = getTransitionAssetId({ fileId });
	return (
		editor.media.getAssets().find((asset) => asset.id === id)?.file ??
		(await getLibraryFile({ fileId }))
	);
}

export const getElementRecipe = (
	element: TimelineElement | CreateTimelineElement,
): TransitionRecipe | undefined =>
	"transitionIn" in element ? element.transitionIn?.recipe : undefined;

let copied = new Map<string, Promise<File | null>>();

/**
 * Keeps what the copied clips need until something else is copied. The project
 * may drop these files before they are pasted, and some are only there.
 */
export function keepCopiedOverlays({
	editor,
	elements,
}: {
	editor: EditorCore;
	elements: readonly CreateTimelineElement[];
}): void {
	const keep = async ({ fileId }: { fileId: string }) => {
		if (await getLibraryFile({ fileId })) return null;
		const file = await findOverlayFile({ editor, fileId });
		if (!file) return null;
		// Read now, as the file itself goes away with the one of the project
		return new File([await file.arrayBuffer()], file.name, { type: file.type });
	};
	copied = new Map();
	for (const element of elements) {
		const fileId = getElementRecipe(element)?.overlay?.fileId;
		if (!fileId || copied.has(fileId)) continue;
		copied.set(
			fileId,
			keep({ fileId }).catch((error) => {
				console.warn("Could not keep the file of a transition:", error);
				return null;
			}),
		);
	}
}

/** Puts the file of a transition in the open project, if it is not there. */
export async function addOverlayToProject({
	editor,
	recipe,
}: {
	editor: EditorCore;
	recipe: TransitionRecipe | undefined;
}): Promise<void> {
	const overlay = recipe?.overlay;
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!overlay || !projectId) return;
	const id = getTransitionAssetId({ fileId: overlay.fileId });
	const isHere = () => editor.media.getAssets().some((item) => item.id === id);
	if (isHere()) return;
	const file =
		(await getLibraryFile({ fileId: overlay.fileId })) ??
		(await copied.get(overlay.fileId));
	if (!file) throw new Error("The file of the transition is missing");
	// The user may have opened another project, or added it twice
	if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
	if (isHere()) return;
	const asset: MediaAsset = {
		id,
		name: overlay.name,
		type: overlay.kind,
		file,
		url: URL.createObjectURL(file),
		width: overlay.width,
		height: overlay.height,
		duration: overlay.kind === "video" ? overlay.duration : undefined,
		ephemeral: true,
	};
	editor.media.setAssets({ assets: [...editor.media.getAssets(), asset] });
	try {
		await storageService.saveMediaAsset({ projectId, mediaAsset: asset });
	} catch (error) {
		editor.media.setAssets({
			assets: editor.media.getAssets().filter((item) => item.id !== id),
		});
		throw error;
	}
}

/** The files that no cut of the project uses any more. */
export function findUnusedOverlayAssets({
	scenes,
	assets,
}: {
	scenes: readonly TScene[];
	assets: readonly MediaAsset[];
}): MediaAsset[] {
	const used = new Set<string>();
	for (const { tracks } of scenes) {
		for (const { elements } of [tracks.main, ...tracks.overlay]) {
			for (const element of elements) {
				// Also where the clips do not touch now, as they may again
				const fileId = getElementRecipe(element)?.overlay?.fileId;
				if (fileId) used.add(getTransitionAssetId({ fileId }));
			}
		}
	}
	return assets.filter(
		({ id, ephemeral }) =>
			ephemeral && id.startsWith(ASSET_PREFIX) && !used.has(id),
	);
}

/** Before anything can be undone, which could need one of them again. */
export async function removeUnusedOverlays({
	editor,
	projectId,
	scenes,
}: {
	editor: EditorCore;
	projectId: string;
	scenes: readonly TScene[];
}): Promise<void> {
	const unused = findUnusedOverlayAssets({
		scenes,
		assets: editor.media.getAssets(),
	});
	if (unused.length === 0) return;
	editor.media.setAssets({
		assets: editor.media.getAssets().filter((item) => !unused.includes(item)),
	});
	for (const { id, url } of unused) {
		if (url) URL.revokeObjectURL(url);
		await storageService.deleteMediaAsset({ projectId, id });
	}
}
