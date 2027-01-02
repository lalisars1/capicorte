import { describe, expect, test } from "bun:test";
import { resolveAnimationPathValueAtTime } from "@/animation";
import {
	buildFollowAnimations,
	type MotionPoint,
	smoothMotion,
} from "@/tracking/motion";

const ticksPerSecond = 120_000;
const frame = ticksPerSecond / 30;
const pose = { offsetX: 0, offsetY: -50, scaleX: 1, scaleY: 1 };

function read(
	animations: Parameters<typeof resolveAnimationPathValueAtTime>[0]["animations"],
	propertyPath: string,
	localTime: number,
): number {
	return resolveAnimationPathValueAtTime({
		animations,
		propertyPath,
		localTime,
		fallbackValue: -999,
	}) as number;
}

describe("following motion", () => {
	test("smoothing calms a shaky path without falling behind", () => {
		const shaky: MotionPoint[] = Array.from({ length: 90 }, (_, i) => ({
			time: i * frame,
			x: i * 5 + (i % 2 ? 3 : -3),
			y: 0,
			size: 1,
		}));
		const smooth = smoothMotion({
			points: shaky,
			smoothness: 40,
			ticksPerSecond,
		});
		for (const [i, point] of smooth.entries()) {
			expect(Math.abs(point.x - i * 5)).toBeLessThan(2.5);
		}
		expect(Math.abs(smooth[45].x - 225)).toBeLessThan(0.3);
	});

	test("a few keyframes repeat the whole path", () => {
		const points: MotionPoint[] = Array.from({ length: 300 }, (_, i) => ({
			time: i * frame,
			x: Math.sin(i / 20) * 300,
			y: i < 150 ? 0 : (i - 150) * 2,
			size: 1,
		}));
		const animations = buildFollowAnimations({
			animations: undefined,
			points,
			pose,
			smoothness: 0,
			followSize: false,
			ticksPerSecond,
		});
		const channel = animations?.["transform.positionX"] as { keys: unknown[] };
		expect(channel.keys.length).toBeLessThan(150);
		for (const { time, x, y } of points) {
			expect(
				Math.abs(read(animations, "transform.positionX", time) - x),
			).toBeLessThan(0.7);
			expect(
				Math.abs(read(animations, "transform.positionY", time) - (y - 50)),
			).toBeLessThan(0.7);
		}
		expect(animations?.["transform.scaleX"]).toBeUndefined();
	});

	test("distance and size grow with the object, earlier keyframes stay", () => {
		const build = (
			from: number,
			animations?: ReturnType<typeof buildFollowAnimations>,
		) =>
			buildFollowAnimations({
				animations,
				points: [
					{ time: from, x: 100, y: 0, size: 1 },
					{ time: from + 10 * frame, x: 100, y: 0, size: 2 },
				],
				pose,
				smoothness: 0,
				followSize: true,
				ticksPerSecond,
			});
		const first = build(0);
		expect(read(first, "transform.positionY", 10 * frame)).toBe(-100);
		expect(read(first, "transform.scaleX", 10 * frame)).toBe(2);
		expect(read(first, "transform.scaleY", 5 * frame)).toBe(1.5);
		const second = build(20 * frame, first);
		expect(read(second, "transform.positionY", 10 * frame)).toBe(-100);
		expect(read(second, "transform.positionY", 30 * frame)).toBe(-100);
		expect(read(second, "transform.positionY", 20 * frame)).toBe(-50);
	});
});
