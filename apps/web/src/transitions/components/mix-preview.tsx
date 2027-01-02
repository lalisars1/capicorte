import { useEffect, useId, useRef } from "react";
import { transitionMixer } from "@/services/renderer/transition-mixer";
import type { MixTransitionType } from "@/transitions";
import { videoCache } from "@/services/video-cache/service";
import { getLibraryFile } from "@/transitions/custom/files";
import { drawOverlay } from "@/transitions/custom/overlay-painter";
import { loadOverlaySource } from "@/transitions/custom/overlay-source";
import { loadRecipePicture } from "@/transitions/custom/picture";
import type { TransitionRecipe } from "@/transitions/custom/recipe";

const SIZE = 160;
const LOOP_MS = 2400;
const STILL_PROGRESS = 0.5;

interface Pictures {
	from: OffscreenCanvas;
	to: OffscreenCanvas;
}

const pictures = new Map<string, Pictures>();

function drawPicture({
	label,
	colors,
	width,
	height,
}: {
	label: string;
	colors: [string, string];
	width: number;
	height: number;
}): OffscreenCanvas {
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext("2d");
	if (!ctx) return canvas;
	const gradient = ctx.createLinearGradient(0, 0, width, height);
	gradient.addColorStop(0, colors[0]);
	gradient.addColorStop(1, colors[1]);
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, width, height);
	ctx.fillStyle = "white";
	ctx.font = `bold ${Math.round(height * 0.35)}px sans-serif`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillText(label, width / 2, height / 2);
	return canvas;
}

function getPictures({
	width,
	height,
}: {
	width: number;
	height: number;
}): Pictures {
	const key = `${width}x${height}`;
	const existing = pictures.get(key);
	if (existing) return existing;
	const size = { width, height };
	const created = {
		from: drawPicture({ label: "1", colors: ["#fbbf24", "#f43f5e"], ...size }),
		to: drawPicture({ label: "2", colors: ["#38bdf8", "#4f46e5"], ...size }),
	};
	pictures.set(key, created);
	return created;
}

/** Fills the canvas with a transition between two example pictures. */
export async function drawPreview({
	canvas,
	type,
	recipe,
	progress,
	videoKey,
	overlayFile,
}: {
	canvas: HTMLCanvasElement;
	type: MixTransitionType;
	recipe?: TransitionRecipe;
	progress: number;
	/** Each preview reads the video on its own. */
	videoKey: string;
	overlayFile: File | null;
}): Promise<void> {
	const { width, height } = canvas;
	const overlay = recipe?.overlay;
	const source =
		overlay && overlayFile
			? await loadOverlaySource({
					key: videoKey,
					file: overlayFile,
					overlay,
					progress,
				})
			: null;
	const { from, to } = getPictures({ width, height });
	transitionMixer.setPicture({ side: "from", source: from });
	transitionMixer.setPicture({ side: "to", source: to });
	const mixed = transitionMixer.mix({
		type,
		recipe,
		progress,
		pictureWidth: width,
		pictureHeight: height,
		area: { x: 0, y: 0, width, height },
	});
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.drawImage(mixed, 0, 0);
	if (recipe && overlay && source) {
		drawOverlay({
			ctx,
			overlay,
			direction: recipe.direction,
			source: source.picture,
			progress,
			width,
			height,
		});
	}
}

/** Draws again and again, one picture after the other. Returns how to stop. */
export function playPreview({
	draw,
}: {
	draw: (args: { progress: number }) => Promise<void>;
}): () => void {
	let frame = 0;
	let isPlaying = true;
	const startedAt = performance.now();
	const tick = async (now: number) => {
		try {
			await draw({ progress: getLoopProgress({ elapsed: now - startedAt }) });
		} catch (error) {
			console.warn("Could not draw a preview:", error);
			return;
		}
		if (isPlaying) frame = requestAnimationFrame(tick);
	};
	frame = requestAnimationFrame(tick);
	return () => {
		isPlaying = false;
		cancelAnimationFrame(frame);
	};
}

/** Where a preview that repeats is, resting a little at both ends. */
function getLoopProgress({ elapsed }: { elapsed: number }): number {
	const loop = (Math.max(0, elapsed) % LOOP_MS) / LOOP_MS;
	return Math.min(Math.max((loop - 0.15) / 0.7, 0), 1);
}

async function prepare({
	type,
	recipe,
}: {
	type: MixTransitionType;
	recipe?: TransitionRecipe;
}): Promise<File | null> {
	await transitionMixer.prepare({ type });
	if (recipe?.picture) await loadRecipePicture({ picture: recipe.picture });
	return recipe?.overlay
		? await getLibraryFile({ fileId: recipe.overlay.fileId })
		: null;
}

/** Still in the middle of the change, and moving while the mouse is over it. */
export function MixPreview({
	type,
	recipe,
}: {
	type: MixTransitionType;
	recipe?: TransitionRecipe;
}) {
	const ref = useRef<HTMLCanvasElement>(null);
	const videoKey = `preview-${useId()}`;

	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) return;
		const card = canvas.closest(".group") ?? canvas;
		let overlayFile: File | null = null;
		let stopPlaying: (() => void) | null = null;
		let isMounted = true;
		const draw = ({ progress }: { progress: number }) =>
			drawPreview({ canvas, type, recipe, progress, videoKey, overlayFile });
		// The clips are about to change when the file in front covers the most
		const drawStill = () =>
			void draw({ progress: recipe?.overlay?.swapAt ?? STILL_PROGRESS }).catch(
				(error) => console.warn("Could not draw a preview:", error),
			);

		void prepare({ type, recipe }).then((file) => {
			overlayFile = file;
			if (isMounted && !stopPlaying) drawStill();
		});
		const play = () => {
			stopPlaying?.();
			stopPlaying = playPreview({ draw });
		};
		const stop = () => {
			stopPlaying?.();
			stopPlaying = null;
			drawStill();
		};
		card.addEventListener("pointerenter", play);
		card.addEventListener("pointerleave", stop);
		return () => {
			isMounted = false;
			stopPlaying?.();
			videoCache.clearVideo({ mediaId: videoKey });
			card.removeEventListener("pointerenter", play);
			card.removeEventListener("pointerleave", stop);
		};
	}, [type, recipe, videoKey]);

	return (
		<canvas
			ref={ref}
			width={SIZE}
			height={SIZE}
			aria-hidden="true"
			className="size-full"
		/>
	);
}
