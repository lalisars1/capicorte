import type { TCanvasSize } from "@/project/types";

export const MIN_CANVAS_DIMENSION = 16;
/** Bigger canvases fail on common graphics cards and video encoders. */
export const MAX_CANVAS_DIMENSION = 4096;
const MAX_AUTOMATIC_DIMENSION = 3840;
const DEFAULT_SHORT_SIDE = 1080;

export const RESOLUTION_PRESETS = [
	{ shortSide: 480, label: "480p" },
	{ shortSide: 720, label: "720p (HD)" },
	{ shortSide: 1080, label: "1080p (Full HD)" },
	{ shortSide: 1440, label: "1440p (2K)" },
	{ shortSide: 2160, label: "2160p (4K)" },
] as const;

/** Video encoders only take even sizes. */
export function clampCanvasDimension(value: number): number {
	const even = Math.round(value / 2) * 2;
	return Math.min(MAX_CANVAS_DIMENSION, Math.max(MIN_CANVAS_DIMENSION, even));
}

function scaleCanvasSize({
	size,
	scale,
}: {
	size: TCanvasSize;
	scale: number;
}): TCanvasSize {
	return {
		width: clampCanvasDimension(size.width * scale),
		height: clampCanvasDimension(size.height * scale),
	};
}

/** Canvas size for a photo or video, which can be larger than we can edit. */
export function fitCanvasSizeToMedia(size: TCanvasSize): TCanvasSize {
	const longSide = Math.max(size.width, size.height);
	return scaleCanvasSize({
		size,
		scale: Math.min(1, MAX_AUTOMATIC_DIMENSION / longSide),
	});
}

export function getShortSide({ width, height }: TCanvasSize): number {
	return Math.min(width, height);
}

/** Same proportions, new resolution. */
export function withResolution({
	size,
	shortSide,
}: {
	size: TCanvasSize;
	shortSide: number;
}): TCanvasSize {
	const longSide = Math.max(size.width, size.height);
	return scaleCanvasSize({
		size,
		scale: Math.min(
			shortSide / getShortSide(size),
			MAX_CANVAS_DIMENSION / longSide,
		),
	});
}

/** New proportions, same resolution when it is one of the usual ones. */
export function withProportion({
	size,
	proportion,
}: {
	size: TCanvasSize;
	proportion: TCanvasSize;
}): TCanvasSize {
	const shortSide = getShortSide(size);
	const isUsual = RESOLUTION_PRESETS.some(
		(preset) => preset.shortSide === shortSide,
	);
	return withResolution({
		size: proportion,
		shortSide: isUsual ? shortSide : DEFAULT_SHORT_SIDE,
	});
}

export function hasSameProportion({
	left,
	right,
}: {
	left: TCanvasSize;
	right: TCanvasSize;
}): boolean {
	const ratio = left.width / left.height / (right.width / right.height);
	return Math.abs(ratio - 1) < 0.01;
}
