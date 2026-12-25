const BLOCK_SIZE = 4800;
const TARGET_RMS = 10 ** (-18 / 20);
const SILENCE_RMS = 10 ** (-55 / 20);
const MAX_GAIN = 10 ** (24 / 20);
const KNEE = 0.7;
const HEADROOM = 0.28;

function softLimit(value: number): number {
	const level = Math.abs(value);
	if (level <= KNEE) return value;
	return (
		Math.sign(value) * (KNEE + HEADROOM * Math.tanh((level - KNEE) / HEADROOM))
	);
}

/**
 * Brings the spoken parts to a comfortable level, ignoring the pauses, and
 * rounds off peaks so that the result never clips. Works in place.
 */
export function normalizeLoudness({
	channels,
}: {
	channels: Float32Array[];
}): void {
	const length = channels[0]?.length ?? 0;
	const blocks: number[] = [];
	for (let start = 0; start < length; start += BLOCK_SIZE) {
		const end = Math.min(length, start + BLOCK_SIZE);
		let sum = 0;
		for (const channel of channels) {
			for (let i = start; i < end; i++) sum += channel[i] * channel[i];
		}
		blocks.push(sum / ((end - start) * channels.length));
	}

	const loudest = blocks.reduce((max, power) => Math.max(max, power), 0);
	const gate = Math.max(SILENCE_RMS ** 2, loudest / 100);
	const active = blocks.filter((power) => power >= gate);
	if (active.length === 0) return;

	const rms = Math.sqrt(
		active.reduce((sum, power) => sum + power, 0) / active.length,
	);
	const gain = Math.min(MAX_GAIN, TARGET_RMS / rms);
	for (const channel of channels) {
		for (let i = 0; i < length; i++) channel[i] = softLimit(channel[i] * gain);
	}
}

/** Rounds off peaks above the knee without changing the overall level. */
export function limitPeaks({ channels }: { channels: Float32Array[] }): void {
	for (const channel of channels) {
		for (let i = 0; i < channel.length; i++) channel[i] = softLimit(channel[i]);
	}
}
