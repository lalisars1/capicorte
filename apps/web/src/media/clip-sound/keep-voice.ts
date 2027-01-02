const FRAME = 480;
/** How late the library gives back each sample. */
const DELAY = 960;
/** It expects the range of 16 bit samples. */
const SCALE = 32768;
const FRAMES_PER_SLICE = 50;

/**
 * Keeps the voice and takes out everything else, with the RNNoise neural
 * network. Expects 48 kHz.
 */
export async function keepVoice({
	samples,
	amount,
	onProgress,
}: {
	samples: Float32Array;
	/** 0 to 1: how much of the rest goes away. */
	amount: number;
	onProgress?: (progress: number) => void;
}): Promise<Float32Array> {
	// Almost 2 MB, only for who uses it
	const { default: createModule } = await import(
		"@jitsi/rnnoise-wasm/dist/rnnoise-sync.js"
	);
	const rnnoise = createModule();
	await rnnoise.ready;
	const state = rnnoise._rnnoise_create(0);
	const pointer = rnnoise._malloc(FRAME * 4);
	const output = new Float32Array(samples.length);

	try {
		const frames = Math.ceil((samples.length + DELAY) / FRAME);
		for (let frame = 0; frame < frames; frame++) {
			const start = frame * FRAME;
			// Read again every time, since it changes when the memory grows
			let heap = rnnoise.HEAPF32.subarray(pointer / 4, pointer / 4 + FRAME);
			for (let i = 0; i < FRAME; i++) {
				heap[i] = (samples[start + i] ?? 0) * SCALE;
			}
			rnnoise._rnnoise_process_frame(state, pointer, pointer);
			heap = rnnoise.HEAPF32.subarray(pointer / 4, pointer / 4 + FRAME);
			for (let i = 0; i < FRAME; i++) {
				const at = start + i - DELAY;
				if (at < 0 || at >= output.length) continue;
				output[at] = (heap[i] / SCALE) * amount + samples[at] * (1 - amount);
			}
			if (frame % FRAMES_PER_SLICE === FRAMES_PER_SLICE - 1) {
				onProgress?.(frame / frames);
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
		}
	} finally {
		rnnoise._rnnoise_destroy(state);
		rnnoise._free(pointer);
	}
	return output;
}
