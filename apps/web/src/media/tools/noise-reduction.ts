const FRAME_SIZE = 2048;
const HOP_SIZE = FRAME_SIZE / 4;
const BIN_COUNT = FRAME_SIZE / 2 + 1;
const MAX_PROFILE_FRAMES = 400;
const NOISE_PERCENTILE = 0.15;
/** Ratio between the RMS and the 15th percentile of Rayleigh noise. */
const PERCENTILE_TO_RMS = 2.48;
const PRIOR_SMOOTHING = 0.96;
const FRAMES_PER_SLICE = 400;

const COS_TABLE = new Float32Array(FRAME_SIZE / 2);
const SIN_TABLE = new Float32Array(FRAME_SIZE / 2);
for (let i = 0; i < FRAME_SIZE / 2; i++) {
	COS_TABLE[i] = Math.cos((2 * Math.PI * i) / FRAME_SIZE);
	SIN_TABLE[i] = Math.sin((2 * Math.PI * i) / FRAME_SIZE);
}

/** Square-root Hann, applied on both analysis and synthesis. */
const WINDOW = new Float32Array(FRAME_SIZE);
for (let i = 0; i < FRAME_SIZE; i++) {
	WINDOW[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME_SIZE));
}

/** In-place radix-2 FFT of FRAME_SIZE points. */
function fft({ re, im }: { re: Float32Array; im: Float32Array }): void {
	for (let i = 1, j = 0; i < FRAME_SIZE; i++) {
		let bit = FRAME_SIZE >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			const tempRe = re[i];
			re[i] = re[j];
			re[j] = tempRe;
			const tempIm = im[i];
			im[i] = im[j];
			im[j] = tempIm;
		}
	}
	for (let size = 2; size <= FRAME_SIZE; size <<= 1) {
		const half = size >> 1;
		const step = FRAME_SIZE / size;
		for (let start = 0; start < FRAME_SIZE; start += size) {
			for (let k = 0; k < half; k++) {
				const cos = COS_TABLE[k * step];
				const sin = SIN_TABLE[k * step];
				const a = start + k;
				const b = a + half;
				const outRe = re[b] * cos + im[b] * sin;
				const outIm = im[b] * cos - re[b] * sin;
				re[b] = re[a] - outRe;
				im[b] = im[a] - outIm;
				re[a] += outRe;
				im[a] += outIm;
			}
		}
	}
}

function loadFrame({
	samples,
	start,
	re,
	im,
}: {
	samples: Float32Array;
	start: number;
	re: Float32Array;
	im: Float32Array;
}): void {
	for (let i = 0; i < FRAME_SIZE; i++) {
		re[i] = (samples[start + i] ?? 0) * WINDOW[i];
	}
	im.fill(0);
	fft({ re, im });
}

/** Power of the steady background noise in each frequency bin. */
function estimateNoisePower({
	samples,
	frameCount,
}: {
	samples: Float32Array;
	frameCount: number;
}): Float32Array {
	const re = new Float32Array(FRAME_SIZE);
	const im = new Float32Array(FRAME_SIZE);
	const step = Math.max(1, Math.floor(frameCount / MAX_PROFILE_FRAMES));
	const magnitudes: Float32Array[] = [];

	for (let frame = 0; frame < frameCount; frame += step) {
		const start = (frame - 3) * HOP_SIZE;
		if (start < 0 || start + FRAME_SIZE > samples.length) continue;
		loadFrame({ samples, start, re, im });
		const magnitude = new Float32Array(BIN_COUNT);
		let energy = 0;
		for (let bin = 0; bin < BIN_COUNT; bin++) {
			magnitude[bin] = Math.hypot(re[bin], im[bin]);
			energy += magnitude[bin];
		}
		// Digital silence says nothing about the noise of the recording
		if (energy > 1e-3) magnitudes.push(magnitude);
	}

	const power = new Float32Array(BIN_COUNT);
	if (magnitudes.length === 0) return power;

	const column = new Float32Array(magnitudes.length);
	const index = Math.floor(magnitudes.length * NOISE_PERCENTILE);
	for (let bin = 0; bin < BIN_COUNT; bin++) {
		for (let i = 0; i < magnitudes.length; i++) column[i] = magnitudes[i][bin];
		column.sort();
		power[bin] = (column[index] * PERCENTILE_TO_RMS) ** 2;
	}
	return power;
}

/**
 * Removes steady background noise (hiss, fans, hum) with a Wiener filter. The
 * noise is learned from the quietest moments of the recording itself.
 */
export async function reduceNoise({
	samples,
	strength,
	onProgress,
}: {
	samples: Float32Array;
	/** 0 leaves the audio untouched, 1 is the strongest setting. */
	strength: number;
	onProgress?: (progress: number) => void;
}): Promise<Float32Array> {
	if (strength <= 0 || samples.length < FRAME_SIZE * 2) return samples;

	// Starts three hops early so that every sample is covered by four frames
	const frameCount = Math.ceil(samples.length / HOP_SIZE) + 3;
	const noise = estimateNoisePower({ samples, frameCount });
	const output = new Float32Array(samples.length);
	const re = new Float32Array(FRAME_SIZE);
	const im = new Float32Array(FRAME_SIZE);
	const previousClean = new Float32Array(BIN_COUNT);
	const floor = 10 ** (-(6 + 24 * strength) / 20);

	for (let frame = 0; frame < frameCount; frame++) {
		const start = (frame - 3) * HOP_SIZE;
		loadFrame({ samples, start, re, im });

		for (let bin = 0; bin < BIN_COUNT; bin++) {
			const noisePower = noise[bin] + 1e-12;
			const power = re[bin] * re[bin] + im[bin] * im[bin];
			const prior =
				(PRIOR_SMOOTHING * previousClean[bin]) / noisePower +
				(1 - PRIOR_SMOOTHING) * Math.max(power / noisePower - 1, 0);
			const gain = Math.max(floor, prior / (1 + prior));
			previousClean[bin] = gain * gain * power;

			re[bin] *= gain;
			im[bin] *= gain;
			if (bin > 0 && bin < FRAME_SIZE / 2) {
				re[FRAME_SIZE - bin] = re[bin];
				im[FRAME_SIZE - bin] = -im[bin];
			}
		}

		// The inverse transform is a forward one on the conjugate
		for (let i = 0; i < FRAME_SIZE; i++) im[i] = -im[i];
		fft({ re, im });
		for (let i = 0; i < FRAME_SIZE; i++) {
			const at = start + i;
			if (at < 0 || at >= output.length) continue;
			// Four overlapping Hann windows add up to 2
			output[at] += (re[i] * WINDOW[i]) / (FRAME_SIZE * 2);
		}

		if (frame % FRAMES_PER_SLICE === FRAMES_PER_SLICE - 1) {
			onProgress?.(frame / frameCount);
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	}

	onProgress?.(1);
	return output;
}
