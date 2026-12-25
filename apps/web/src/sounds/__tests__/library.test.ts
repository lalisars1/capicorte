import { describe, expect, test } from "bun:test";
import { renderLibrarySound, SOUND_LIBRARY } from "../library";

describe("sound library", () => {
	test("has unique ids and names", () => {
		for (const key of ["id", "name"] as const) {
			const values = SOUND_LIBRARY.map((sound) => sound[key]);
			expect(new Set(values).size).toBe(values.length);
		}
	});

	for (const sound of SOUND_LIBRARY) {
		test(`${sound.id} is audible, does not clip and ends in silence`, () => {
			const samples = renderLibrarySound(sound);
			let peak = 0;
			let energy = 0;
			let sum = 0;
			for (const sample of samples) {
				peak = Math.max(peak, Math.abs(sample));
				energy += sample * sample;
				sum += sample;
			}
			expect(peak).toBeGreaterThan(0.6);
			expect(peak).toBeLessThanOrEqual(0.801);
			expect(Math.sqrt(energy / samples.length)).toBeGreaterThan(0.015);
			expect(Math.abs(sum / samples.length)).toBeLessThan(0.05);
			expect(Math.abs(samples[samples.length - 1])).toBeLessThan(0.001);
		});
	}
});
