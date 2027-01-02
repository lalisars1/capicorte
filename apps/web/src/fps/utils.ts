import type { FrameRate } from "opencut-wasm";
import type { MediaAsset } from "@/media/types";
import { TICKS_PER_SECOND } from "@/wasm";

type MediaAssetFpsInput = Pick<MediaAsset, "type" | "fps">;

const STANDARD_FRAME_RATES: Array<{ value: number; rate: FrameRate }> = [
	{ value: 24_000 / 1_001, rate: { numerator: 24_000, denominator: 1_001 } },
	{ value: 24, rate: { numerator: 24, denominator: 1 } },
	{ value: 25, rate: { numerator: 25, denominator: 1 } },
	{ value: 30_000 / 1_001, rate: { numerator: 30_000, denominator: 1_001 } },
	{ value: 30, rate: { numerator: 30, denominator: 1 } },
	{ value: 48, rate: { numerator: 48, denominator: 1 } },
	{ value: 50, rate: { numerator: 50, denominator: 1 } },
	{ value: 60_000 / 1_001, rate: { numerator: 60_000, denominator: 1_001 } },
	{ value: 60, rate: { numerator: 60, denominator: 1 } },
	{ value: 120, rate: { numerator: 120, denominator: 1 } },
];

/** Recordings that drop a few frames average a little off the standard. */
const STANDARD_FRAME_RATE_TOLERANCE = 0.01;

export function frameRateToFloat(rate: FrameRate): number {
	return rate.numerator / rate.denominator;
}

export function frameRatesEqual({
	a,
	b,
}: {
	a: FrameRate;
	b: FrameRate;
}): boolean {
	return a.numerator === b.numerator && a.denominator === b.denominator;
}

/**
 * Always gives a rate whose frames last a whole number of ticks. With any other
 * one there is no timecode and nothing snaps to the frames.
 */
export function floatToFrameRate(fps: number): FrameRate {
	const distance = ({ value }: { value: number }) => Math.abs(fps - value);
	const nearest = STANDARD_FRAME_RATES.reduce((best, candidate) =>
		distance(candidate) < distance(best) ? candidate : best,
	);
	if (distance(nearest) <= nearest.value * STANDARD_FRAME_RATE_TOLERANCE) {
		return nearest.rate;
	}

	const ticksPerFrame = Math.max(1, Math.round(TICKS_PER_SECOND / fps));
	const divisor = gcd({ left: TICKS_PER_SECOND, right: ticksPerFrame });
	return {
		numerator: TICKS_PER_SECOND / divisor,
		denominator: ticksPerFrame / divisor,
	};
}

/** Projects saved before could keep a rate without whole frames. */
export function repairFrameRate(rate: FrameRate): FrameRate {
	const hasWholeFrames =
		(TICKS_PER_SECOND * rate.denominator) % rate.numerator === 0;
	return hasWholeFrames ? rate : floatToFrameRate(frameRateToFloat(rate));
}

function gcd({ left, right }: { left: number; right: number }): number {
	let a = Math.abs(left);
	let b = Math.abs(right);
	while (b !== 0) {
		const remainder = a % b;
		a = b;
		b = remainder;
	}
	return a || 1;
}

export function getHighestImportedVideoFps({
	mediaAssets,
}: {
	mediaAssets: MediaAssetFpsInput[];
}): number | null {
	let highestFps: number | null = null;

	for (const asset of mediaAssets) {
		const fps = asset.fps ?? Number.NaN;
		if (asset.type !== "video") continue;
		if (!Number.isFinite(fps) || fps <= 0) continue;

		highestFps = highestFps === null ? fps : Math.max(highestFps, fps);
	}

	return highestFps;
}

export function getRaisedProjectFpsForImportedMedia({
	currentFps,
	importedAssets,
}: {
	currentFps: FrameRate;
	importedAssets: MediaAssetFpsInput[];
}): FrameRate | null {
	const highestImportedVideoFps = getHighestImportedVideoFps({
		mediaAssets: importedAssets,
	});

	const currentFpsFloat = frameRateToFloat(currentFps);

	if (highestImportedVideoFps === null || highestImportedVideoFps <= currentFpsFloat) {
		return null;
	}

	const raised = floatToFrameRate(highestImportedVideoFps);
	return frameRateToFloat(raised) > currentFpsFloat ? raised : null;
}
