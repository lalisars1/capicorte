import { describe, expect, test } from "bun:test";
import { buildDefaultParamValues, getBuiltInElementParams } from "@/params/registry";
import { getFadeGain, withoutFade, type AudioCapableElement } from "@/timeline/audio-state";
import { TICKS_PER_SECOND } from "@/wasm";
import { keepVoice } from "../keep-voice";
import { BETTER_VOICE, ORIGINAL_SOUND, readClipSound, SOUND_EFFECTS } from "../settings";
import { stretchSound } from "@/retime/stretch";

const definitions = getBuiltInElementParams({ type: "audio" });
const RATE = 48000;
const clip = (params: Record<string, number>, seconds = 10) =>
	({
		type: "audio",
		duration: seconds * TICKS_PER_SECOND,
		params,
	}) as unknown as AudioCapableElement;
const rms = (samples: Float32Array, from: number, to: number) => {
	const part = samples.subarray(from * RATE, to * RATE);
	return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
};

describe("sound settings", () => {
	test("older clips and new ones keep the sound of the file", () => {
		expect(readClipSound({ params: {} })).toBeNull();
		expect(readClipSound({ params: buildDefaultParamValues(definitions) })).toBeNull();
		expect(readClipSound({ params: { ...BETTER_VOICE, ...ORIGINAL_SOUND } })).toBeNull();
		expect(readClipSound({ params: BETTER_VOICE })?.denoise).toBe("voice");
	});

	test("the buttons and effects only use what the properties offer", () => {
		for (const values of [BETTER_VOICE, ORIGINAL_SOUND]) {
			for (const [key, value] of Object.entries(values)) {
				const param = definitions.find((definition) => definition.key === key);
				expect([key, typeof value]).toEqual([key, typeof param?.default]);
			}
		}
		const effect = definitions.find(({ key }) => key === "sound.effect");
		const options = effect?.type === "select" ? effect.options : [];
		expect(options.map(({ value }) => String(value))).toEqual(["none", ...SOUND_EFFECTS]);
	});
});

describe("fades", () => {
	test("rises at the start and falls at the end", () => {
		const element = clip({ "fade.in": 2, "fade.out": 4 });
		const at = (localTime: number) => getFadeGain({ element, localTime });
		expect([at(0), at(1), at(5), at(8), at(10)]).toEqual([0, 0.5, 1, 0.5, 0]);
		expect(getFadeGain({ element: clip({}), localTime: 0 })).toBe(1);
	});

	test("both fit in a short clip", () => {
		const element = clip({ "fade.in": 6, "fade.out": 2 }, 4);
		expect(getFadeGain({ element, localTime: 3 })).toBe(1);
		expect(getFadeGain({ element, localTime: 1.5 })).toBe(0.5);
	});

	test("a cut does not silence the middle", () => {
		const element = clip({ "fade.in": 1, "fade.out": 1 });
		expect(withoutFade({ element, side: "out" }).params).toEqual({ "fade.in": 1, "fade.out": 0 });
	});
});

test("keeps only the voice, at the same moment", async () => {
	const length = RATE * 6;
	const voice = new Float32Array(length);
	const samples = new Float32Array(length);
	let random = 7;
	for (let i = 0; i < length; i++) {
		const t = i / RATE;
		if (t % 2 > 1) {
			for (let h = 1; h < 24; h++) {
				const f = 130 * h;
				const formant = Math.exp(-(((f - 600) / 300) ** 2)) + 0.6 * Math.exp(-(((f - 1800) / 500) ** 2));
				voice[i] += 0.06 * formant * Math.sin(2 * Math.PI * f * t + 3 * h * Math.sin(t * 5));
			}
		}
		random = (random * 16807) % 2147483647;
		samples[i] = voice[i] + (random / 2147483647 - 0.5) * 0.06;
	}
	const clean = await keepVoice({ samples, amount: 1 });
	expect(clean.length).toBe(length);
	expect(rms(clean, 4.3, 4.9)).toBeLessThan(rms(samples, 4.3, 4.9) / 20);
	let same = 0;
	let energy = 0;
	for (let i = RATE * 5.3; i < RATE * 5.9; i++) {
		same += clean[i] * voice[i];
		energy += voice[i] * voice[i];
	}
	expect(same / energy).toBeGreaterThan(0.8);
});

test("changes the pitch and not the length", async () => {
	const length = RATE * 2;
	const tone = Float32Array.from({ length }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE));
	const [higher, second] = await stretchSound({ channels: [tone, tone], length, semitones: 12 });
	expect([higher.length, second.length]).toEqual([length, length]);
	let crossings = 0;
	for (let i = RATE / 2; i < RATE * 1.5; i++) {
		if (higher[i - 1] < 0 && higher[i] >= 0) crossings++;
	}
	expect(Math.abs(crossings - 880)).toBeLessThan(12);
	expect(rms(higher, 1.8, 1.95)).toBeGreaterThan(0.15);
});
