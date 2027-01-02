import { describe, expect, test } from "bun:test";
import { stretchSound } from "../stretch";

const RATE = 48000;
const MOMENTS = [0.5, 1.3, 2.45, 3.2, 4.6, 5.5, 6.1, 7.4, 8.3, 9.9, 10.8];

/** Short beeps, all with their middle at a known moment. */
function buildBeeps(): Float32Array {
	const samples = new Float32Array(RATE * 12);
	for (const moment of MOMENTS) {
		const from = Math.round((moment - 0.15) * RATE);
		for (let i = 0; i < RATE * 0.3; i++) {
			samples[from + i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / RATE);
		}
	}
	return samples;
}

/** The middle of the sound around a moment, in seconds. */
function findMiddle(samples: Float32Array, around: number, reach: number): number {
	let power = 0;
	let weighted = 0;
	const from = Math.max(0, Math.round((around - reach) * RATE));
	for (let i = from; i < (around + reach) * RATE && i < samples.length; i++) {
		power += samples[i] ** 2;
		weighted += samples[i] ** 2 * i;
	}
	return weighted / power / RATE;
}

const measureDelays = (samples: Float32Array, tempo: number) =>
	MOMENTS.map(
		(moment) =>
			findMiddle(samples, moment / tempo, 0.34 / tempo) - moment / tempo,
	);
/**
 * A piece next to complete silence has nothing to be matched with and lands up
 * to this much later, in the time of the original sound.
 */
const TOLERANCE = 0.012;
const average = (values: number[]) =>
	values.reduce((sum, value) => sum + value, 0) / values.length;

describe("stretchSound", () => {
	test.each([0.25, 0.5, 0.75, 1.25, 1.5, 2, 3])(
		"at %px the sound is on time",
		async (tempo) => {
			const beeps = buildBeeps();
			const length = Math.ceil(beeps.length / tempo);
			const [result] = await stretchSound({ channels: [beeps], length, tempo });
			expect(result.length).toBe(length);
			expect(Math.abs(average(measureDelays(result, tempo)))).toBeLessThan(
				TOLERANCE / Math.min(1, tempo),
			);
		},
	);

	test.each([-12, -5, 5, 12])("%p semitones keep it on time", async (semitones) => {
		const beeps = buildBeeps();
		const { length } = beeps;
		const [result] = await stretchSound({ channels: [beeps], length, semitones });
		expect(Math.abs(average(measureDelays(result, 1)))).toBeLessThan(TOLERANCE);
	});

	test("starts where it is asked to", async () => {
		const beeps = buildBeeps();
		const [result] = await stretchSound({
			channels: [beeps],
			start: RATE * 2,
			length: RATE,
			tempo: 2,
		});
		expect(Math.abs(findMiddle(result, 0.225, 0.14) - 0.225)).toBeLessThan(0.03);
	});
});
