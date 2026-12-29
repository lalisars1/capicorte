import type { LayerTransitionType } from "@/transitions";
import type { QuadTransformDescriptor } from "./compositor/types";
import type { MixArea } from "./transition-mixer";

export type TransitionRole = "in" | "out";

export interface TransitionLook {
	transform: QuadTransformDescriptor;
	opacity: number;
	/** How much black covers the clip, from 0 to 1. */
	black: number;
	/** The columns of the canvas where the clip shows. */
	clip: { left: number; right: number } | null;
}

interface Size {
	width: number;
	height: number;
}

interface Bounds {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

function getBounds(transform: QuadTransformDescriptor): Bounds {
	const angle = (transform.rotationDegrees * Math.PI) / 180;
	const cos = Math.abs(Math.cos(angle));
	const sin = Math.abs(Math.sin(angle));
	const halfWidth = (transform.width * cos + transform.height * sin) / 2;
	const halfHeight = (transform.width * sin + transform.height * cos) / 2;
	return {
		left: transform.centerX - halfWidth,
		right: transform.centerX + halfWidth,
		top: transform.centerY - halfHeight,
		bottom: transform.centerY + halfHeight,
	};
}

/** Whether `top` hides everything that `bottom` shows on the canvas. */
export function coversOnCanvas({
	top,
	bottom,
	canvas,
}: {
	top: QuadTransformDescriptor;
	bottom: QuadTransformDescriptor;
	canvas: Size;
}): boolean {
	if (top.rotationDegrees % 180 !== 0) return false;
	const a = getBounds(top);
	const b = getBounds(bottom);
	return (
		a.left <= Math.max(b.left, 0) + 1 &&
		a.top <= Math.max(b.top, 0) + 1 &&
		a.right >= Math.min(b.right, canvas.width) - 1 &&
		a.bottom >= Math.min(b.bottom, canvas.height) - 1
	);
}

/** The part of the canvas that the clips take, or null when it is empty. */
export function getMixArea({
	transforms,
	canvas,
}: {
	transforms: QuadTransformDescriptor[];
	canvas: Size;
}): MixArea | null {
	const bounds = transforms.map(getBounds);
	// A clip that fits exactly must not take one more line because of rounding
	const start = (values: number[]) =>
		Math.max(0, Math.floor(Math.min(...values) + 0.01));
	const end = (values: number[], limit: number) =>
		Math.min(limit, Math.ceil(Math.max(...values) - 0.01));
	const x = start(bounds.map(({ left }) => left));
	const y = start(bounds.map(({ top }) => top));
	const width = end(bounds.map(({ right }) => right), canvas.width) - x;
	const height = end(bounds.map(({ bottom }) => bottom), canvas.height) - y;
	return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function ease(value: number): number {
	return value * value * (3 - 2 * value);
}

function scaled(
	transform: QuadTransformDescriptor,
	scale: number,
): QuadTransformDescriptor {
	return {
		...transform,
		width: transform.width * scale,
		height: transform.height * scale,
	};
}

/**
 * How one of the two clips looks at `progress` (0 to 1). The clip that comes in
 * is always drawn over the one that leaves.
 */
export function getTransitionLook({
	type,
	role,
	progress,
	transform,
	otherTransform,
	isCovered,
	canvas,
}: {
	type: LayerTransitionType;
	role: TransitionRole;
	progress: number;
	transform: QuadTransformDescriptor;
	otherTransform: QuadTransformDescriptor | null;
	/** Whether the clip that comes in ends up hiding the other one. */
	isCovered: boolean;
	canvas: Size;
}): TransitionLook {
	const isIncoming = role === "in";
	const look: TransitionLook = { transform, opacity: 1, black: 0, clip: null };
	// Fading both clips lets the background through, so the one below stays
	// solid when it can and otherwise leaves late.
	const fadingOpacity = isIncoming
		? progress
		: isCovered
			? 1
			: 1 - progress ** 3;

	switch (type) {
		case "dissolve":
			return { ...look, opacity: fadingOpacity };
		case "fade": {
			const isShown = isIncoming ? progress >= 0.5 : progress < 0.5;
			return {
				...look,
				opacity: isShown ? 1 : 0,
				black: 1 - Math.abs(progress - 0.5) * 2,
			};
		}
		case "slide": {
			const { left, right } = getBounds(transform);
			const offset = isIncoming
				? Math.max(canvas.width, canvas.width - left) * (1 - ease(progress))
				: -Math.max(canvas.width, right) * ease(progress);
			return {
				...look,
				transform: { ...transform, centerX: transform.centerX + offset },
			};
		}
		case "zoom":
			return {
				...look,
				opacity: fadingOpacity,
				transform: scaled(
					transform,
					isIncoming ? 0.5 + ease(progress) / 2 : 1 + ease(progress) * 0.6,
				),
			};
		case "wipe": {
			const own = getBounds(transform);
			const other = otherTransform ? getBounds(otherTransform) : own;
			const left = Math.max(0, Math.min(own.left, other.left));
			const right = Math.min(canvas.width, Math.max(own.right, other.right));
			const edge = Math.round(left + (right - left) * ease(progress));
			return {
				...look,
				clip: isIncoming
					? { left: 0, right: edge }
					: { left: edge, right: canvas.width },
			};
		}
	}
}
