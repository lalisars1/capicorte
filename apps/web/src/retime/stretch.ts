import { SimpleFilter, SoundTouch } from "soundtouchjs";

const BLOCK = 4096;
const BLOCKS_PER_SLICE = 40;

/**
 * Changes the speed of a sound without changing its pitch, or the other way
 * around, keeping everything at the moment where it should be heard.
 */
export async function stretchSound({
	channels,
	start = 0,
	length,
	tempo = 1,
	semitones = 0,
	onProgress,
}: {
	channels: Float32Array[];
	/** The sample that is heard first. */
	start?: number;
	/** In samples, of the result. */
	length: number;
	/** 2 is twice as fast. */
	tempo?: number;
	semitones?: number;
	onProgress?: (progress: number) => void;
}): Promise<Float32Array[]> {
	const [left, right = left] = channels;
	const soundTouch = new SoundTouch();
	soundTouch.tempo = tempo;
	soundTouch.pitchSemitones = semitones;

	// The sound is built of pieces that are played at their own speed, so only
	// one point of each can be on time. Here it is the middle.
	const { seekWindowLength: piece, seekLength: search } = soundTouch.stretch;
	const shift = (piece / 2) * (soundTouch.tempo - 1) - search / 2;
	// A lower pitch is made before the pieces, and a higher one after them
	const first = Math.round(start + shift * Math.min(1, soundTouch.rate));

	const filter = new SimpleFilter(
		{
			extract: (target, frames, position) => {
				// The silence after the end pushes out what is still inside
				const end = left.length + piece + BLOCK * 8;
				const count = Math.max(0, Math.min(frames, end - first - position));
				for (let i = 0; i < count; i++) {
					target[i * 2] = left[first + position + i] ?? 0;
					target[i * 2 + 1] = right[first + position + i] ?? 0;
				}
				return count;
			},
		},
		soundTouch,
	);

	const result = channels.map(() => new Float32Array(length));
	const block = new Float32Array(BLOCK * 2);
	let written = 0;
	for (let turn = 1; written < length; turn++) {
		const count = filter.extract(block, BLOCK);
		if (count === 0) break;
		for (let i = 0; i < count && written < length; i++, written++) {
			for (let channel = 0; channel < result.length; channel++) {
				result[channel][written] = block[i * 2 + channel];
			}
		}
		if (turn % BLOCKS_PER_SLICE === 0) {
			onProgress?.(written / length);
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	}
	return result;
}
