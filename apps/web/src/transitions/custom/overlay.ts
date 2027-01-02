/** A picture or a video that passes in front while the clips change. */
export interface RecipeOverlay {
	/** Comes from what is in the file, so equal files are kept only once. */
	fileId: string;
	kind: "image" | "video";
	name: string;
	width: number;
	height: number;
	/** In seconds, and 0 for pictures. */
	duration: number;
	hasSound: boolean;
	isSoundOn: boolean;
	/** From 0 to 1. */
	volume: number;
	background: OverlayBackground;
	/** At 1 it covers the whole canvas. */
	size: number;
	/** From -1, at the left or at the top, to 1. In the middle it is 0. */
	x: number;
	y: number;
	entrance: OverlayEntrance;
	/** When the clips change, as a part of the transition. */
	swapAt: number;
}

export const OVERLAY_BACKGROUNDS = [
	{ value: "keep", name: "Manter" },
	{ value: "green", name: "Tirar o verde" },
	{ value: "black", name: "Tirar o preto" },
] as const;

export const OVERLAY_ENTRANCES = [
	{ value: "none", name: "Direto" },
	{ value: "fade", name: "Aparecer aos poucos" },
	{ value: "slide", name: "Deslizar" },
	{ value: "grow", name: "Crescer" },
	{ value: "spin", name: "Girar" },
] as const;

export type OverlayBackground = (typeof OVERLAY_BACKGROUNDS)[number]["value"];
export type OverlayEntrance = (typeof OVERLAY_ENTRANCES)[number]["value"];

export const MAX_OVERLAY_BYTES = 50 * 1024 * 1024;
export const MAX_OVERLAY_SECONDS = 10;
export const OVERLAY_SIZE = { min: 0.05, max: 2 };
export const OVERLAY_SWAP = { min: 0.05, max: 0.95 };
const MAX_SIDE = 16384;

function readNumber({
	value,
	min,
	max,
	fallback,
}: {
	value: unknown;
	min: number;
	max: number;
	fallback: number;
}): number {
	return typeof value === "number" && Number.isFinite(value)
		? Math.min(max, Math.max(min, value))
		: fallback;
}

export function isOverlayFileId(value: unknown): value is string {
	return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

/** Like the recipe around it, it may come from any file. */
export function readOverlay(value: unknown): RecipeOverlay | null {
	if (typeof value !== "object" || value === null) return null;
	const given = value as Record<string, unknown>;
	const { fileId, kind, name } = given;
	if (!isOverlayFileId(fileId)) return null;
	if (kind !== "image" && kind !== "video") return null;
	const side = (length: unknown) =>
		Math.round(
			readNumber({ value: length, min: 0, max: MAX_SIDE, fallback: 0 }),
		);
	const width = side(given.width);
	const height = side(given.height);
	const duration = readNumber({
		value: given.duration,
		min: 0,
		max: MAX_OVERLAY_SECONDS,
		fallback: 0,
	});
	if (width === 0 || height === 0) return null;
	if (kind === "video" && duration === 0) return null;
	return {
		fileId,
		kind,
		name: typeof name === "string" ? name.slice(0, 120) : "",
		width,
		height,
		duration: kind === "video" ? duration : 0,
		hasSound: kind === "video" && given.hasSound === true,
		isSoundOn: given.isSoundOn !== false,
		volume: readNumber({ value: given.volume, min: 0, max: 1, fallback: 1 }),
		background:
			OVERLAY_BACKGROUNDS.find((option) => option.value === given.background)
				?.value ?? "keep",
		size: readNumber({ value: given.size, ...OVERLAY_SIZE, fallback: 1 }),
		x: readNumber({ value: given.x, min: -1, max: 1, fallback: 0 }),
		y: readNumber({ value: given.y, min: -1, max: 1, fallback: 0 }),
		entrance:
			OVERLAY_ENTRANCES.find((option) => option.value === given.entrance)
				?.value ?? "none",
		swapAt: readNumber({ value: given.swapAt, ...OVERLAY_SWAP, fallback: 0.5 }),
	};
}

export interface OverlayPose {
	centerX: number;
	centerY: number;
	width: number;
	height: number;
	/** In radians. */
	angle: number;
	opacity: number;
}

const smooth = (value: number) => value * value * (3 - 2 * value);
const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Where it is at one moment. It is at its place around the moment when the
 * clips change, and comes in before and leaves after.
 */
export function getOverlayPose({
	overlay,
	direction,
	progress,
	canvas,
}: {
	overlay: RecipeOverlay;
	/** To where it slides, with down and right as positive. */
	direction: { x: number; y: number };
	progress: number;
	canvas: { width: number; height: number };
}): OverlayPose {
	const { entrance, swapAt } = overlay;
	const entered = smooth(clamp(progress / (swapAt * 0.7)));
	const left = smooth(
		clamp((progress - swapAt - (1 - swapAt) * 0.3) / ((1 - swapAt) * 0.7)),
	);
	const shown = entered * (1 - left);

	const scale =
		Math.max(canvas.width / overlay.width, canvas.height / overlay.height) *
		overlay.size;
	const width = overlay.width * scale;
	const height = overlay.height * scale;
	const pose: OverlayPose = {
		centerX: (canvas.width / 2) * (1 + overlay.x),
		centerY: (canvas.height / 2) * (1 + overlay.y),
		width,
		height,
		angle: 0,
		opacity: 1,
	};
	switch (entrance) {
		case "none":
			return pose;
		case "fade":
			return { ...pose, opacity: shown };
		case "grow":
			return { ...pose, width: width * shown, height: height * shown };
		case "spin":
			return {
				...pose,
				width: width * shown,
				height: height * shown,
				angle: (left + entered - 1) * Math.PI,
			};
		case "slide": {
			// Enough to be outside from any position
			const way = left + entered - 1;
			const distanceX =
				(canvas.width + width) / 2 + Math.abs(pose.centerX - canvas.width / 2);
			const distanceY =
				(canvas.height + height) / 2 +
				Math.abs(pose.centerY - canvas.height / 2);
			return {
				...pose,
				centerX: pose.centerX + direction.x * way * distanceX,
				centerY: pose.centerY + direction.y * way * distanceY,
			};
		}
	}
}
