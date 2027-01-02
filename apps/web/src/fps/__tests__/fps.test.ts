import { describe, expect, test } from "bun:test";
import { TICKS_PER_SECOND } from "@/wasm";
import {
	floatToFrameRate,
	frameRateToFloat,
	getHighestImportedVideoFps,
	getRaisedProjectFpsForImportedMedia,
	repairFrameRate,
} from "@/fps/utils";

describe("getHighestImportedVideoFps", () => {
	test("returns the highest valid video fps", () => {
		expect(
			getHighestImportedVideoFps({
				mediaAssets: [
					{ type: "audio" },
					{ type: "video", fps: 30 },
					{ type: "image", fps: 120 },
					{ type: "video", fps: 60 },
				],
			}),
		).toBe(60);
	});

	test("ignores missing and invalid fps values", () => {
		expect(
			getHighestImportedVideoFps({
				mediaAssets: [
					{ type: "video" },
					{ type: "video", fps: 0 },
					{ type: "video", fps: -10 },
					{ type: "audio", fps: 120 },
				],
			}),
		).toBeNull();
	});
});

describe("floatToFrameRate", () => {
	test("keeps the standard rates exact", () => {
		expect(floatToFrameRate(30)).toEqual({ numerator: 30, denominator: 1 });
		expect(floatToFrameRate(24)).toEqual({ numerator: 24, denominator: 1 });
		expect(floatToFrameRate(23.976)).toEqual({
			numerator: 24_000,
			denominator: 1_001,
		});
		expect(floatToFrameRate(59.94)).toEqual({
			numerator: 60_000,
			denominator: 1_001,
		});
	});

	test("takes a recording that is almost standard to the standard", () => {
		expect(floatToFrameRate(30.1)).toEqual({ numerator: 30, denominator: 1 });
		expect(floatToFrameRate(29.83)).toEqual({
			numerator: 30_000,
			denominator: 1_001,
		});
		expect(floatToFrameRate(60.2)).toEqual({ numerator: 60, denominator: 1 });
	});

	test("any other rate has whole frames and stays close", () => {
		for (const fps of [0.7, 7.3, 14, 14.73, 17.123456, 27, 33.3, 90, 144, 240]) {
			const rate = floatToFrameRate(fps);
			expect((TICKS_PER_SECOND * rate.denominator) % rate.numerator).toBe(0);
			expect(Math.abs(frameRateToFloat(rate) / fps - 1)).toBeLessThan(0.002);
		}
	});
});

describe("repairFrameRate", () => {
	test("changes only the rates without whole frames", () => {
		const ntsc = { numerator: 30_000, denominator: 1_001 };
		expect(repairFrameRate(ntsc)).toBe(ntsc);
		const broken = { numerator: 1_473, denominator: 100 };
		const repaired = repairFrameRate(broken);
		expect(frameRateToFloat(repaired)).toBeCloseTo(14.73, 2);
		expect(repairFrameRate(repaired)).toBe(repaired);
	});
});

describe("getRaisedProjectFpsForImportedMedia", () => {
	test("a recording just above the project does not change it", () => {
		expect(
			getRaisedProjectFpsForImportedMedia({
				currentFps: { numerator: 30, denominator: 1 },
				importedAssets: [{ type: "video", fps: 30.1 }],
			}),
		).toBeNull();
	});

	test("raises the project fps to match a higher-fps import", () => {
		expect(
			getRaisedProjectFpsForImportedMedia({
				currentFps: { numerator: 30, denominator: 1 },
				importedAssets: [{ type: "video", fps: 60 }],
			}),
		).toEqual({ numerator: 60, denominator: 1 });
	});

	test("does not lower the project fps for lower-fps imports", () => {
		expect(
			getRaisedProjectFpsForImportedMedia({
				currentFps: { numerator: 60, denominator: 1 },
				importedAssets: [{ type: "video", fps: 10 }],
			}),
		).toBeNull();
	});

	test("ignores non-video imports", () => {
		expect(
			getRaisedProjectFpsForImportedMedia({
				currentFps: { numerator: 30, denominator: 1 },
				importedAssets: [
					{ type: "image", fps: 60 },
					{ type: "audio", fps: 120 },
				],
			}),
		).toBeNull();
	});
});
