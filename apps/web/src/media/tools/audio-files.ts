import {
	ALL_FORMATS,
	AudioBufferSink,
	AudioBufferSource,
	BlobSource,
	BufferTarget,
	Conversion,
	EncodedPacketSink,
	EncodedVideoPacketSource,
	Input,
	Mp4OutputFormat,
	Output,
} from "mediabunny";
import { limitPeaks, normalizeLoudness } from "./loudness";
import { reduceNoise } from "./noise-reduction";

const OUTPUT_SAMPLE_RATE = 48000;
const MAX_CHANNELS = 2;

export interface EnhanceOptions {
	/** 0 to 1 */
	noiseReduction: number;
	/** 0 to 1 */
	voiceBoost: number;
	normalize: boolean;
}

function replaceExtension({
	name,
	suffix,
}: {
	name: string;
	suffix: string;
}): string {
	return `${name.replace(/\.[^.]+$/, "")}${suffix}`;
}

function openInput({ file }: { file: Blob }): Input {
	return new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
}

async function decodeAudio({ file }: { file: Blob }): Promise<AudioBuffer> {
	const input = openInput({ file });
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new Error("Este arquivo não tem áudio");

		const chunks: { buffer: AudioBuffer; timestamp: number }[] = [];
		for await (const chunk of new AudioBufferSink(track).buffers(0)) {
			chunks.push(chunk);
		}
		const last = chunks.at(-1);
		if (!last) throw new Error("Este arquivo não tem áudio");

		const { sampleRate } = last.buffer;
		const channelCount = Math.min(MAX_CHANNELS, last.buffer.numberOfChannels);
		const length = Math.round(last.timestamp * sampleRate) + last.buffer.length;
		const result = new AudioBuffer({
			length,
			numberOfChannels: channelCount,
			sampleRate,
		});
		for (const { buffer, timestamp } of chunks) {
			const offset = Math.round(timestamp * sampleRate);
			for (let channel = 0; channel < channelCount; channel++) {
				const data = buffer.getChannelData(channel);
				result.copyToChannel(
					offset < 0 ? data.slice(-offset) : data,
					channel,
					Math.max(0, offset),
				);
			}
		}
		return result;
	} finally {
		input.dispose();
	}
}

function encodeWav({ buffer }: { buffer: AudioBuffer }): Blob {
	const { numberOfChannels, sampleRate, length } = buffer;
	const dataSize = length * numberOfChannels * 2;
	const view = new DataView(new ArrayBuffer(44 + dataSize));
	const writeText = ({ at, text }: { at: number; text: string }) => {
		for (let i = 0; i < text.length; i++) {
			view.setUint8(at + i, text.charCodeAt(i));
		}
	};
	writeText({ at: 0, text: "RIFF" });
	view.setUint32(4, 36 + dataSize, true);
	writeText({ at: 8, text: "WAVEfmt " });
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, numberOfChannels, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * numberOfChannels * 2, true);
	view.setUint16(32, numberOfChannels * 2, true);
	view.setUint16(34, 16, true);
	writeText({ at: 36, text: "data" });
	view.setUint32(40, dataSize, true);

	for (let channel = 0; channel < numberOfChannels; channel++) {
		const data = buffer.getChannelData(channel);
		for (let i = 0; i < length; i++) {
			const sample = Math.max(-1, Math.min(1, data[i]));
			view.setInt16(
				44 + (i * numberOfChannels + channel) * 2,
				sample * 0x7fff,
				true,
			);
		}
	}
	return new Blob([view.buffer], { type: "audio/wav" });
}

/** Takes only the sound of a video, without re-encoding it when possible. */
export async function extractAudioFile({
	file,
	name,
}: {
	file: File;
	name: string;
}): Promise<File> {
	const input = openInput({ file });
	try {
		const target = new BufferTarget();
		const conversion = await Conversion.init({
			input,
			output: new Output({ format: new Mp4OutputFormat(), target }),
			video: { discard: true },
			showWarnings: false,
		});
		if (conversion.isValid) {
			await conversion.execute();
			if (target.buffer) {
				return new File(
					[target.buffer],
					replaceExtension({ name, suffix: " (áudio).m4a" }),
					{ type: "audio/mp4" },
				);
			}
		}
	} finally {
		input.dispose();
	}

	const buffer = await decodeAudio({ file });
	return new File(
		[encodeWav({ buffer })],
		replaceExtension({ name, suffix: " (áudio).wav" }),
		{ type: "audio/wav" },
	);
}

/** Equalizer and compressor that bring a voice forward. Also resamples. */
async function renderVoiceChain({
	buffer,
	boost,
}: {
	buffer: AudioBuffer;
	boost: number;
}): Promise<AudioBuffer> {
	const context = new OfflineAudioContext(
		buffer.numberOfChannels,
		Math.ceil(buffer.duration * OUTPUT_SAMPLE_RATE),
		OUTPUT_SAMPLE_RATE,
	);
	const source = new AudioBufferSourceNode(context, { buffer });
	const nodes: AudioNode[] = [source];
	if (boost > 0) {
		nodes.push(
			new BiquadFilterNode(context, { type: "highpass", frequency: 80 }),
			new BiquadFilterNode(context, {
				type: "peaking",
				frequency: 250,
				Q: 0.8,
				gain: -3 * boost,
			}),
			new BiquadFilterNode(context, {
				type: "peaking",
				frequency: 3000,
				Q: 0.7,
				gain: 6 * boost,
			}),
			new DynamicsCompressorNode(context, {
				threshold: -28,
				knee: 12,
				ratio: 1 + 4 * boost,
				attack: 0.005,
				release: 0.15,
			}),
		);
	}
	for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
	nodes[nodes.length - 1].connect(context.destination);
	source.start();
	return context.startRendering();
}

async function enhanceBuffer({
	buffer,
	options,
	onProgress,
}: {
	buffer: AudioBuffer;
	options: EnhanceOptions;
	onProgress?: (progress: number) => void;
}): Promise<AudioBuffer> {
	const count = buffer.numberOfChannels;
	for (let channel = 0; channel < count; channel++) {
		const cleaned = await reduceNoise({
			samples: buffer.getChannelData(channel).slice(),
			strength: options.noiseReduction,
			onProgress: (progress) => onProgress?.((channel + progress) / count),
		});
		buffer.getChannelData(channel).set(cleaned);
	}

	const result = await renderVoiceChain({ buffer, boost: options.voiceBoost });
	const channels = Array.from({ length: count }, (_, channel) =>
		result.getChannelData(channel),
	);
	if (options.normalize) normalizeLoudness({ channels });
	else limitPeaks({ channels });
	return result;
}

/** Same picture, untouched, with a new soundtrack. */
async function replaceVideoAudio({
	file,
	buffer,
}: {
	file: File;
	buffer: AudioBuffer;
}): Promise<ArrayBuffer> {
	const input = openInput({ file });
	try {
		const track = await input.getPrimaryVideoTrack();
		const decoderConfig = await track?.getDecoderConfig();
		if (!track?.codec || !decoderConfig) {
			throw new Error("Não foi possível ler a imagem deste vídeo");
		}

		const target = new BufferTarget();
		const output = new Output({ format: new Mp4OutputFormat(), target });
		const videoSource = new EncodedVideoPacketSource(track.codec);
		const audioSource = new AudioBufferSource({
			codec: "aac",
			bitrate: 192_000,
		});
		output.addVideoTrack(videoSource, { rotation: track.rotation });
		output.addAudioTrack(audioSource);
		await output.start();

		const addPicture = async () => {
			for await (const packet of new EncodedPacketSink(track).packets()) {
				// Edited phone videos can start slightly before zero
				if (packet.timestamp < 0) continue;
				await videoSource.add(packet, { decoderConfig });
			}
			videoSource.close();
		};
		const addSound = async () => {
			await audioSource.add(buffer);
			audioSource.close();
		};
		await Promise.all([addPicture(), addSound()]);
		await output.finalize();
		if (!target.buffer) throw new Error("Não foi possível salvar o vídeo");
		return target.buffer;
	} finally {
		input.dispose();
	}
}

/** Cleans up the sound of an audio file or of a video, keeping its picture. */
export async function enhanceMediaFile({
	file,
	name,
	isVideo,
	options,
	onProgress,
}: {
	file: File;
	name: string;
	isVideo: boolean;
	options: EnhanceOptions;
	onProgress?: (progress: number) => void;
}): Promise<File> {
	const buffer = await enhanceBuffer({
		buffer: await decodeAudio({ file }),
		options,
		onProgress: (progress) => onProgress?.(progress * 0.9),
	});
	if (isVideo) {
		return new File(
			[await replaceVideoAudio({ file, buffer })],
			replaceExtension({ name, suffix: " (melhorado).mp4" }),
			{ type: "video/mp4" },
		);
	}
	return new File(
		[encodeWav({ buffer })],
		replaceExtension({ name, suffix: " (melhorado).wav" }),
		{ type: "audio/wav" },
	);
}

/** Browser recordings have no duration, so they are stored as WAV instead. */
export async function recordingToWavFile({
	recording,
	name,
}: {
	recording: Blob;
	name: string;
}): Promise<File> {
	const buffer = await decodeAudio({ file: recording });
	return new File([encodeWav({ buffer })], `${name}.wav`, {
		type: "audio/wav",
	});
}
