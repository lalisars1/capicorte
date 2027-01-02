import { videoCache } from "@/services/video-cache/service";
import type { RecipeOverlay } from "./overlay";
import type { OverlaySource } from "./overlay-painter";

const MAX_PICTURES = 12;

const pictures = new Map<string, Promise<HTMLImageElement | null>>();

async function decode({ file }: { file: Blob }) {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return image;
	} catch (error) {
		console.warn("Could not read the picture of a transition:", error);
		return null;
	} finally {
		URL.revokeObjectURL(url);
	}
}

function loadPicture({ fileId, file }: { fileId: string; file: Blob }) {
	const existing = pictures.get(fileId);
	if (existing) return existing;
	for (const key of pictures.keys()) {
		if (pictures.size < MAX_PICTURES) break;
		pictures.delete(key);
	}
	const picture = decode({ file });
	pictures.set(fileId, picture);
	return picture;
}

/** What the file shows at one moment. A video lasts as long as the transition. */
export async function loadOverlaySource({
	key,
	file,
	overlay,
	progress,
}: {
	/** Each place that plays a video on its own needs another one. */
	key: string;
	file: File;
	overlay: RecipeOverlay;
	progress: number;
}): Promise<{ picture: OverlaySource; version: number } | null> {
	if (overlay.kind === "image") {
		const picture = await loadPicture({ fileId: overlay.fileId, file });
		return picture && { picture, version: 0 };
	}
	try {
		const frame = await videoCache.getFrameAt({
			mediaId: key,
			file,
			// Past the last frame there would be none
			time: Math.min(
				overlay.duration * progress,
				Math.max(0, overlay.duration - 0.05),
			),
			canBeSeeThrough: true,
		});
		return frame && { picture: frame.canvas, version: frame.timestamp };
	} catch (error) {
		console.warn("Could not read the video of a transition:", error);
		return null;
	}
}
