import { describe, expect, test } from "bun:test";
import { findAutoCrop } from "../auto-crop";
import { limitPeaks, normalizeLoudness } from "../loudness";
import { reduceNoise } from "../noise-reduction";

const SAMPLE_RATE = 48000;

function seededNoise() {
	let state = 1234567;
	return () => {
		state = (state * 1103515245 + 12345) % 2147483648;
		return (state / 2147483648) * 2 - 1;
	};
}

function rms(samples: Float32Array, from: number, to: number): number {
	let sum = 0;
	for (let i = from; i < to; i++) sum += samples[i] ** 2;
	return Math.sqrt(sum / (to - from));
}

describe("reduceNoise", () => {
	test("lowers hiss in the pauses and keeps the voice level", async () => {
		const noise = seededNoise();
		const samples = new Float32Array(SAMPLE_RATE * 4);
		for (let i = 0; i < samples.length; i++) {
			const time = i / SAMPLE_RATE;
			const isTalking = time % 1 > 0.5;
			samples[i] =
				noise() * 0.02 +
				(isTalking ? 0.3 * Math.sin(2 * Math.PI * 440 * time) : 0);
		}
		const cleaned = await reduceNoise({ samples, strength: 0.7 });
		expect(cleaned.length).toBe(samples.length);

		const pause = [2.15, 2.4].map((t) => t * SAMPLE_RATE);
		const speech = [2.6, 2.9].map((t) => t * SAMPLE_RATE);
		const pauseChange =
			rms(cleaned, pause[0], pause[1]) / rms(samples, pause[0], pause[1]);
		const speechChange =
			rms(cleaned, speech[0], speech[1]) / rms(samples, speech[0], speech[1]);
		expect(pauseChange).toBeLessThan(0.25);
		expect(speechChange).toBeGreaterThan(0.95);
		expect(speechChange).toBeLessThan(1.05);
	});

	test("does nothing at strength zero", async () => {
		const samples = new Float32Array(10000).fill(0.1);
		expect(await reduceNoise({ samples, strength: 0 })).toBe(samples);
	});
});

describe("loudness", () => {
	test("raises a quiet voice without clipping", () => {
		const channel = Float32Array.from(
			{ length: SAMPLE_RATE },
			(_, i) => 0.02 * Math.sin(i / 20),
		);
		normalizeLoudness({ channels: [channel] });
		expect(rms(channel, 0, channel.length)).toBeCloseTo(10 ** (-18 / 20), 2);
	});

	test("keeps silence silent and peaks below full scale", () => {
		const silence = new Float32Array(SAMPLE_RATE);
		normalizeLoudness({ channels: [silence] });
		expect(rms(silence, 0, silence.length)).toBe(0);

		const loud = Float32Array.from([0.5, 3, -3]);
		limitPeaks({ channels: [loud] });
		expect(loud[0]).toBe(0.5);
		expect(Math.max(...loud)).toBeLessThan(1);
		expect(Math.min(...loud)).toBeGreaterThan(-1);
	});
});

describe("findAutoCrop", () => {
	/** White picture with a red box from 60% to 80% across, 20% to 60% down. */
	const width = 160;
	const height = 100;
	const data = new Uint8ClampedArray(width * height * 4).fill(255);
	for (let y = 20; y < 60; y++) {
		for (let x = 96; x < 128; x++) {
			data.set([200, 20, 20, 255], (y * width + x) * 4);
		}
	}
	const pixels = { data, width, height };

	const containsSubject = (crop: ReturnType<typeof findAutoCrop>) =>
		crop.x <= 0.61 &&
		crop.x + crop.width >= 0.79 &&
		crop.y <= 0.21 &&
		crop.y + crop.height >= 0.59;

	test("frames the subject in any shape", () => {
		const crop = findAutoCrop({ pixels, aspect: null });
		expect(containsSubject(crop)).toBe(true);
		expect(crop.width * crop.height).toBeLessThan(0.25);
	});

	test.each([1, 16 / 9, 9 / 16, 4 / 3])("keeps the aspect %p", (aspect) => {
		const crop = findAutoCrop({ pixels, aspect });
		expect((crop.width * width) / (crop.height * height)).toBeCloseTo(aspect);
		expect(containsSubject(crop)).toBe(true);
		expect(crop.x).toBeGreaterThanOrEqual(0);
		expect(crop.y).toBeGreaterThanOrEqual(0);
		expect(crop.x + crop.width).toBeLessThanOrEqual(1.0001);
		expect(crop.y + crop.height).toBeLessThanOrEqual(1.0001);
	});

	test("keeps a plain image whole", () => {
		const plain = new Uint8ClampedArray(width * height * 4).fill(128);
		expect(
			findAutoCrop({ pixels: { data: plain, width, height }, aspect: null }),
		).toEqual({ x: 0, y: 0, width: 1, height: 1 });
	});
});
