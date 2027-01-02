import type { ParamValues } from "@/params";

export const SOUND_EFFECTS = [
	"phone",
	"radio",
	"echo",
	"cave",
	"robot",
	"underwater",
] as const;
export type SoundEffect = (typeof SOUND_EFFECTS)[number];

/** What is done to the sound of a clip, besides its volume. */
export interface ClipSoundSettings {
	denoise: "steady" | "voice" | null;
	/** 0 to 1 */
	denoiseAmount: number;
	/** 0 to 1 */
	voice: number;
	normalize: boolean;
	/** In dB */
	bass: number;
	treble: number;
	/** In semitones */
	pitch: number;
	effect: SoundEffect | null;
}

const isSoundEffect = (value: unknown): value is SoundEffect =>
	SOUND_EFFECTS.some((effect) => effect === value);

/** Null while the sound is used as it is in the file. */
export function readClipSound({
	params,
}: {
	params: ParamValues;
}): ClipSoundSettings | null {
	const number = (key: string, fallback: number) => {
		const value = params[key];
		return typeof value === "number" && Number.isFinite(value)
			? value
			: fallback;
	};
	const denoise = params["sound.denoise"];
	const denoiseAmount = number("sound.denoiseAmount", 80) / 100;
	const effect = params["sound.effect"];
	const settings: ClipSoundSettings = {
		denoise:
			denoiseAmount > 0 && (denoise === "steady" || denoise === "voice")
				? denoise
				: null,
		denoiseAmount,
		voice: number("sound.voice", 0) / 100,
		normalize: params["sound.normalize"] === true,
		bass: number("sound.bass", 0),
		treble: number("sound.treble", 0),
		pitch: number("sound.pitch", 0),
		effect: isSoundEffect(effect) ? effect : null,
	};
	// Has no meaning by itself, and would make equal settings look different
	if (!settings.denoise) settings.denoiseAmount = 0;
	const isUntouched =
		!settings.denoise &&
		settings.voice <= 0 &&
		!settings.normalize &&
		settings.bass === 0 &&
		settings.treble === 0 &&
		settings.pitch === 0 &&
		!settings.effect;
	return isUntouched ? null : settings;
}

/** One click for who just wants a voice to be heard well. */
export const BETTER_VOICE: ParamValues = {
	"sound.denoise": "voice",
	"sound.denoiseAmount": 80,
	"sound.voice": 50,
	"sound.normalize": true,
};

export const ORIGINAL_SOUND: ParamValues = {
	"sound.denoise": "none",
	"sound.denoiseAmount": 80,
	"sound.voice": 0,
	"sound.normalize": false,
	"sound.bass": 0,
	"sound.treble": 0,
	"sound.pitch": 0,
	"sound.effect": "none",
};

export function isSoundParam({ key }: { key: string }): boolean {
	return key.startsWith("sound.") || key.startsWith("fade.");
}
