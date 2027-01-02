import { limitPeaks, normalizeLoudness } from "@/media/tools/loudness";
import { reduceNoise } from "@/media/tools/noise-reduction";
import { stretchSound } from "@/retime/stretch";
import { buildVoiceNodes } from "@/media/tools/voice-nodes";
import { keepVoice } from "./keep-voice";
import type { ClipSoundSettings, SoundEffect } from "./settings";

const SAMPLE_RATE = 48000;

/** The same sound in one channel takes half of the time and of the memory. */
function readChannels({ buffer }: { buffer: AudioBuffer }): Float32Array[] {
	const left = buffer.getChannelData(0);
	if (buffer.numberOfChannels === 1) return [left];
	const right = buffer.getChannelData(1);
	return left.every((value, i) => value === right[i]) ? [left] : [left, right];
}

function toBuffer({ channels }: { channels: Float32Array[] }): AudioBuffer {
	const buffer = new AudioBuffer({
		length: channels[0].length,
		numberOfChannels: channels.length,
		sampleRate: SAMPLE_RATE,
	});
	for (const [index, channel] of channels.entries()) {
		buffer.getChannelData(index).set(channel);
	}
	return buffer;
}

async function resample({
	buffer,
}: {
	buffer: AudioBuffer;
}): Promise<AudioBuffer> {
	if (buffer.sampleRate === SAMPLE_RATE) return buffer;
	const context = new OfflineAudioContext(
		buffer.numberOfChannels,
		Math.ceil(buffer.duration * SAMPLE_RATE),
		SAMPLE_RATE,
	);
	const source = new AudioBufferSourceNode(context, { buffer });
	source.connect(context.destination);
	source.start();
	return context.startRendering();
}

/** Noise that fades away, like the sound coming back from the walls. */
function buildCaveResponse(): AudioBuffer {
	const length = SAMPLE_RATE * 2.2;
	const channels = [1, 2].map((seed) => {
		let random = seed * 7919;
		return Float32Array.from({ length }, (_, i) => {
			random = (random * 16807) % 2147483647;
			return (random / 1073741823.5 - 1) * (1 - i / length) ** 3;
		});
	});
	return toBuffer({ channels });
}

function buildSaturation({ drive }: { drive: number }): Float32Array<ArrayBuffer> {
	const curve = new Float32Array(1025);
	for (let i = 0; i < curve.length; i++) {
		curve[i] = Math.tanh((i / 512 - 1) * drive) / Math.tanh(drive);
	}
	return curve;
}

function connectEffect({
	context,
	input,
	effect,
}: {
	context: OfflineAudioContext;
	input: AudioNode;
	effect: SoundEffect;
}): AudioNode {
	const filter = (type: BiquadFilterType, frequency: number, Q = 0.7) =>
		new BiquadFilterNode(context, { type, frequency, Q });
	const chain = (...nodes: AudioNode[]) =>
		nodes.reduce((from, to) => from.connect(to), input);
	const withOriginal = (wet: AudioNode, original: number) => {
		const output = new GainNode(context);
		input.connect(new GainNode(context, { gain: original })).connect(output);
		wet.connect(output);
		return output;
	};

	switch (effect) {
		case "phone":
			return chain(
				filter("highpass", 500),
				filter("highpass", 500),
				filter("lowpass", 2800),
				filter("lowpass", 2800),
				new WaveShaperNode(context, { curve: buildSaturation({ drive: 3 }) }),
			);
		case "radio":
			return chain(
				filter("highpass", 250),
				filter("lowpass", 4500),
				filter("peaking", 1500, 1),
				new WaveShaperNode(context, { curve: buildSaturation({ drive: 6 }) }),
				filter("lowpass", 5000),
			);
		case "echo": {
			const delay = new DelayNode(context, { delayTime: 0.28 });
			const feedback = new GainNode(context, { gain: 0.45 });
			input.connect(delay);
			delay.connect(feedback).connect(delay);
			return withOriginal(
				delay.connect(new GainNode(context, { gain: 0.6 })),
				1,
			);
		}
		case "cave": {
			const reverb = new ConvolverNode(context, {
				buffer: buildCaveResponse(),
			});
			return withOriginal(
				input
					.connect(filter("lowpass", 3500))
					.connect(reverb)
					.connect(new GainNode(context, { gain: 1.6 })),
				0.7,
			);
		}
		case "robot": {
			const ring = new GainNode(context, { gain: 0 });
			const oscillator = new OscillatorNode(context, { frequency: 55 });
			oscillator.connect(ring.gain);
			oscillator.start();
			input.connect(ring);
			return withOriginal(ring, 0.25);
		}
		case "underwater":
			return chain(filter("lowpass", 450, 3), filter("lowpass", 700));
	}
}

async function renderNodes({
	buffer,
	settings,
}: {
	buffer: AudioBuffer;
	settings: ClipSoundSettings;
}): Promise<AudioBuffer> {
	const context = new OfflineAudioContext(
		settings.effect === "cave" ? 2 : buffer.numberOfChannels,
		buffer.length,
		SAMPLE_RATE,
	);
	const source = new AudioBufferSourceNode(context, { buffer });
	let last: AudioNode = source;
	const nodes: AudioNode[] = buildVoiceNodes({
		context,
		boost: settings.voice,
	});
	if (settings.bass !== 0) {
		nodes.push(
			new BiquadFilterNode(context, {
				type: "lowshelf",
				frequency: 200,
				gain: settings.bass,
			}),
		);
	}
	if (settings.treble !== 0) {
		nodes.push(
			new BiquadFilterNode(context, {
				type: "highshelf",
				frequency: 4000,
				gain: settings.treble,
			}),
		);
	}
	for (const node of nodes) last = last.connect(node);
	if (settings.effect) {
		last = connectEffect({ context, input: last, effect: settings.effect });
	}
	last.connect(context.destination);
	source.start();
	return context.startRendering();
}

function getPower({ channels }: { channels: Float32Array[] }): number {
	let sum = 0;
	for (const channel of channels) {
		for (const value of channel) sum += value * value;
	}
	return sum / channels.length;
}

function matchLevel({
	channels,
	reference,
}: {
	channels: Float32Array[];
	reference: Float32Array[];
}): void {
	const power = getPower({ channels });
	if (power === 0) return;
	const gain = Math.sqrt(getPower({ channels: reference }) / power);
	for (const channel of channels) {
		for (let i = 0; i < channel.length; i++) channel[i] *= gain;
	}
}

/** Applies everything that was asked for, without changing the source. */
export async function processSound({
	buffer: original,
	settings,
	onProgress,
}: {
	buffer: AudioBuffer;
	settings: ClipSoundSettings;
	onProgress?: (progress: number) => void;
}): Promise<AudioBuffer> {
	const source = await resample({ buffer: original });
	let channels = readChannels({ buffer: source });

	if (settings.denoise) {
		const clean = settings.denoise === "voice" ? keepVoice : reduceNoise;
		const cleaned: Float32Array[] = [];
		for (const [index, samples] of channels.entries()) {
			cleaned.push(
				await clean({
					samples,
					amount: settings.denoiseAmount,
					strength: settings.denoiseAmount,
					onProgress: (progress) =>
						onProgress?.(((index + progress) / channels.length) * 0.8),
				}),
			);
		}
		channels = cleaned;
	}
	if (settings.pitch !== 0) {
		channels = await stretchSound({
			channels,
			length: channels[0].length,
			semitones: settings.pitch,
			onProgress: (progress) => onProgress?.(0.8 + progress * 0.15),
		});
	}

	const result = await renderNodes({
		buffer: toBuffer({ channels }),
		settings,
	});
	const output = Array.from({ length: result.numberOfChannels }, (_, channel) =>
		result.getChannelData(channel),
	);
	if (settings.normalize) {
		normalizeLoudness({ channels: output });
	} else {
		// An effect changes the character of the sound, not its volume
		if (settings.effect) matchLevel({ channels: output, reference: channels });
		limitPeaks({ channels: output });
	}
	onProgress?.(1);
	return result;
}
