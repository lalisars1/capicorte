import { describe, expect, test } from "bun:test";
import {
	ObjectTracker,
	type PictureSampler,
	type TrackedBox,
} from "@/tracking/object-tracker";

type Color = [number, number, number];
type Scene = (x: number, y: number) => Color;
const WIDTH = 640;
const HEIGHT = 360;
const FPS = 30;

/** Blotches that look different everywhere and the same every time. */
function blotch(x: number, y: number, seed: number): number {
	const at = (i: number, j: number) => {
		const n = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
		return n - Math.floor(n);
	};
	const i = Math.floor(x);
	const j = Math.floor(y);
	const fx = x - i;
	const fy = y - j;
	const top = at(i, j) * (1 - fx) + at(i + 1, j) * fx;
	const bottom = at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx;
	return top * (1 - fy) + bottom * fy;
}

const background: Scene = (x, y) => {
	const v = blotch(x / 25, y / 25, 1);
	return [60 + v * 90, 90 + v * 70, 70 + blotch(x / 40, y / 40, 2) * 80];
};

/** A round object with its own pattern. */
function withObject(
	scene: Scene,
	object: { x: number; y: number; size: number; seed?: number },
): Scene {
	return (x, y) => {
		const u = (x - object.x) / object.size;
		const v = (y - object.y) / object.size;
		if (u * u + v * v > 0.25) return scene(x, y);
		const p = blotch(u * 6 + 20, v * 6 + 20, object.seed ?? 7);
		return [120 + p * 130, 40 + p * 90, 30 + blotch(u * 4, v * 4, 9) * 160];
	};
}

let noise = 1;
function toSampler(scene: Scene, light = 1): PictureSampler {
	return ({ x, y, width, height, pixelSize }) => {
		const out = new Uint8ClampedArray(width * height * 4);
		for (let j = 0; j < height; j++) {
			for (let i = 0; i < width; i++) {
				const px = x + (i - (width - 1) / 2) * pixelSize;
				const py = y + (j - (height - 1) / 2) * pixelSize;
				const isInside = px >= 0 && py >= 0 && px < WIDTH && py < HEIGHT;
				const color = isInside ? scene(px, py) : [0, 0, 0];
				noise = (noise * 16807) % 2147483647;
				const grain = (noise / 2147483647 - 0.5) * 14;
				for (let c = 0; c < 3; c++) {
					out[(j * width + i) * 4 + c] = color[c] * light + grain;
				}
			}
		}
		return out;
	};
}

function follow({
	box,
	frames,
	scene,
	light = () => 1,
}: {
	box: TrackedBox;
	frames: number;
	scene: (frame: number) => Scene;
	light?: (frame: number) => number;
}) {
	const tracker = ObjectTracker.start({
		box,
		time: 0,
		sample: toSampler(scene(0), light(0)),
	});
	if (!tracker) return null;
	const found = new Map<number, TrackedBox>();
	let lostAt: number | null = null;
	for (let frame = 1; frame <= frames; frame++) {
		const result = tracker.next({
			time: frame / FPS,
			frameWidth: WIDTH,
			frameHeight: HEIGHT,
			sample: toSampler(scene(frame), light(frame)),
		});
		if (result.status === "lost") {
			lostAt = frame;
			break;
		}
		if (result.status === "found") found.set(frame, result.box);
	}
	return { found, lostAt };
}

function worstError(
	found: Map<number, TrackedBox>,
	path: (frame: number) => { x: number; y: number },
): number {
	return Math.max(
		...[...found].map(([frame, box]) => {
			const at = path(frame);
			return Math.hypot(box.x - at.x, box.y - at.y);
		}),
	);
}

describe("object tracker", () => {
	test("follows a moving object through a change of light", () => {
		const path = (f: number) => ({
			x: 150 + f * 3.3,
			y: 180 + Math.sin(f / 9) * 60,
		});
		const result = follow({
			box: { ...path(0), width: 70, height: 70 },
			frames: 90,
			scene: (f) => withObject(background, { ...path(f), size: 64 }),
			light: (f) => 1 - f / 250,
		});
		expect(result?.lostAt).toBeNull();
		expect(result?.found.size).toBe(90);
		expect(worstError(result!.found, path)).toBeLessThan(3);
	});

	test("measures an object that comes closer and goes away", () => {
		const size = (f: number) => 60 * (1 + 0.9 * Math.sin((f / 120) * Math.PI));
		const path = (f: number) => ({ x: 250 + f, y: 180 });
		const result = follow({
			box: { ...path(0), width: 60, height: 60 },
			frames: 120,
			scene: (f) => withObject(background, { ...path(f), size: size(f) }),
		});
		expect(result?.found.size).toBe(120);
		expect(worstError(result!.found, path)).toBeLessThan(5);
		for (const frame of [30, 60, 90, 120]) {
			const measured = result!.found.get(frame)!.width;
			expect(Math.abs(measured / size(frame) - 1)).toBeLessThan(0.1);
		}
	});

	test("keeps up with fast jumps", () => {
		const path = (f: number) => ({ x: 320 + Math.sin(f / 3) * 180, y: 180 });
		const result = follow({
			box: { ...path(0), width: 60, height: 60 },
			frames: 60,
			scene: (f) => withObject(background, { ...path(f), size: 60 }),
		});
		expect(result?.found.size).toBe(60);
		expect(worstError(result!.found, path)).toBeLessThan(3);
	});

	test("waits while the object is hidden for a moment", () => {
		const path = (f: number) => ({ x: 120 + f * 4, y: 180 });
		const post: (scene: Scene) => Scene = (scene) => (x, y) =>
			x > 290 && x < 340 ? [30, 30, 35] : scene(x, y);
		const result = follow({
			box: { ...path(0), width: 50, height: 50 },
			frames: 90,
			scene: (f) => post(withObject(background, { ...path(f), size: 50 })),
		});
		expect(result?.lostAt).toBeNull();
		expect(result!.found.has(90)).toBe(true);
		expect(
			Math.hypot(
				result!.found.get(90)!.x - path(90).x,
				result!.found.get(90)!.y - path(90).y,
			),
		).toBeLessThan(3);
	});

	test("stops when the object disappears or the scene changes", () => {
		const path = (f: number) => ({ x: 200 + f * 2, y: 180 });
		const other: Scene = (x, y) => background(y * 1.3 + 900, x + 400);
		for (const after of [background, other]) {
			const result = follow({
				box: { ...path(0), width: 60, height: 60 },
				frames: 90,
				scene: (f) =>
					f < 40 ? withObject(background, { ...path(f), size: 60 }) : after,
			});
			expect(result?.lostAt).not.toBeNull();
			expect(Math.max(...result!.found.keys())).toBeLessThan(42);
		}
	});

	test("stops when the object leaves the picture", () => {
		const path = (f: number) => ({ x: 500 + f * 4, y: 180 });
		const result = follow({
			box: { ...path(0), width: 60, height: 60 },
			frames: 90,
			scene: (f) => withObject(background, { ...path(f), size: 60 }),
		});
		expect(result?.lostAt).not.toBeNull();
		expect(worstError(result!.found, path)).toBeLessThan(8);
	});

	test("does not switch to a similar object nearby", () => {
		const path = (f: number) => ({ x: 150 + f * 3, y: 140 });
		const result = follow({
			box: { ...path(0), width: 60, height: 60 },
			frames: 90,
			scene: (f) =>
				withObject(
					withObject(background, {
						x: 430 - f * 3,
						y: 215,
						size: 60,
						seed: 12,
					}),
					{ ...path(f), size: 60 },
				),
		});
		expect(result?.found.size).toBe(90);
		expect(worstError(result!.found, path)).toBeLessThan(3);
	});

	test("refuses a plain area", () => {
		const result = follow({
			box: { x: 300, y: 180, width: 60, height: 60 },
			frames: 1,
			scene: () => () => [80, 120, 200],
		});
		expect(result).toBeNull();
	});
});
