import { describe, expect, test } from "bun:test";
import type { TScene } from "@/timeline/types";
import { rescaleScenes } from "../rescale-scenes";
import {
	clampCanvasDimension,
	fitCanvasSizeToMedia,
	withProportion,
	withResolution,
} from "../resolution";

const FULL_HD = { width: 1920, height: 1080 };

describe("canvas resolution", () => {
	test("keeps sizes even and inside the limits", () => {
		expect(clampCanvasDimension(1081)).toBe(1082);
		expect(clampCanvasDimension(1)).toBe(16);
		expect(clampCanvasDimension(99999)).toBe(4096);
	});

	test("a phone photo does not make a giant canvas", () => {
		expect(fitCanvasSizeToMedia({ width: 8000, height: 6000 })).toEqual({
			width: 3840,
			height: 2880,
		});
		expect(fitCanvasSizeToMedia(FULL_HD)).toEqual(FULL_HD);
	});

	test("changes the resolution and keeps the proportion", () => {
		expect(withResolution({ size: FULL_HD, shortSide: 720 })).toEqual({
			width: 1280,
			height: 720,
		});
		expect(withResolution({ size: FULL_HD, shortSide: 2160 })).toEqual({
			width: 3840,
			height: 2160,
		});
	});

	test("changes the proportion and keeps the resolution", () => {
		expect(
			withProportion({
				size: { width: 1280, height: 720 },
				proportion: { width: 1080, height: 1920 },
			}),
		).toEqual({ width: 720, height: 1280 });
	});
});

describe("rescaleScenes", () => {
	test("moved clips and their keyframes follow the canvas", () => {
		const scene = {
			id: "scene",
			tracks: {
				overlay: [],
				main: {
					id: "main",
					type: "video",
					elements: [
						{
							id: "photo",
							type: "image",
							params: {
								"transform.positionX": 800,
								"transform.positionY": -270,
								"transform.scaleX": 1,
							},
							animations: {
								"transform.positionX": {
									keys: [{ id: "k", time: 0, value: 960 }],
								},
							},
						},
					],
				},
				audio: [],
			},
		} as unknown as TScene;
		const [result] = rescaleScenes({
			scenes: [scene],
			from: FULL_HD,
			to: { width: 1080, height: 1920 },
		});
		const [photo] = result.tracks.main.elements;
		expect(photo.params["transform.positionX"]).toBeCloseTo(450);
		expect(photo.params["transform.positionY"]).toBeCloseTo(-480);
		expect(photo.params["transform.scaleX"]).toBe(1);
		const channel = photo.animations?.["transform.positionX"] as unknown as {
			keys: { value: number }[];
		};
		expect(channel.keys[0].value).toBeCloseTo(540);
		// The original is what undo goes back to
		expect(
			scene.tracks.main.elements[0].params["transform.positionX"],
		).toBe(800);
	});
});
