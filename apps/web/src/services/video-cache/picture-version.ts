/**
 * The video reader draws new pictures into the same few canvases, so the canvas
 * alone does not tell whether its picture changed.
 */
const versions = new WeakMap<object, number>();

export function setPictureVersion({
	canvas,
	version,
}: {
	canvas: object;
	version: number;
}): void {
	versions.set(canvas, version);
}

export function getPictureVersion({ canvas }: { canvas: object }): number {
	return versions.get(canvas) ?? 0;
}
