import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from "mediabunny";
import { create } from "zustand";
import type { AudioCapableElement } from "@/timeline/audio-state";
import { getSourceTimeAtClipTime } from "@/retime";
import { TICKS_PER_SECOND } from "@/wasm";
import { processSound } from "./process";
import { type ClipSoundSettings, readClipSound } from "./settings";

/** So that filters and echoes are already going when the clip starts. */
const MARGIN_SECONDS = 0.5;
/** Older ones are made again when they are needed. */
const MAX_KEPT_SECONDS = 20 * 60;

export interface ClipSound {
	buffer: AudioBuffer;
	/** Where it starts in the file, in seconds. */
	start: number;
}

interface ClipSoundRequest {
	key: string;
	clipId: string;
	start: number;
	end: number;
	settings: ClipSoundSettings;
}

interface Job extends ClipSoundRequest {
	source: Blob | AudioBuffer;
	isCancelled: boolean;
	/** An export must get its sound, even if the clip changes meanwhile. */
	isRequired: boolean;
	promise: Promise<ClipSound | null>;
	finish: (sound: ClipSound | null) => void;
}

/** 0 to 1 for each clip whose sound is being made. */
export const useClipSoundProgress = create<{
	progress: Record<string, number>;
}>()(() => ({ progress: {} }));

function setProgress({
	clipId,
	value,
}: {
	clipId: string;
	value: number | null;
}) {
	useClipSoundProgress.setState(({ progress }) => {
		const { [clipId]: _, ...others } = progress;
		return { progress: value === null ? others : { ...others, [clipId]: value } };
	});
}

const ready = new Map<string, ClipSound>();
let jobs: Job[] = [];
let isWorking = false;

/** Null when the clip uses the sound of the file as it is. */
function buildRequest({
	element,
	sourceKey,
}: {
	element: AudioCapableElement;
	sourceKey: string;
}): ClipSoundRequest | null {
	const settings = readClipSound({ params: element.params });
	if (!settings) return null;
	const trimStart = element.trimStart / TICKS_PER_SECOND;
	const span = getSourceTimeAtClipTime({
		clipTime: element.duration / TICKS_PER_SECOND,
		retime: element.retime,
	});
	const start = Math.max(0, trimStart - MARGIN_SECONDS);
	const end = trimStart + span + MARGIN_SECONDS;
	return {
		key: JSON.stringify([sourceKey, start, end, settings]),
		clipId: element.id,
		start,
		end,
		settings,
	};
}

/** The finished sound, if it is there already. */
export function getReadyClipSound(args: {
	element: AudioCapableElement;
	sourceKey: string;
}): ClipSound | null {
	const request = buildRequest(args);
	const sound = request && ready.get(request.key);
	if (!sound) return null;
	// The last one used is the last one to be thrown away
	ready.delete(request.key);
	ready.set(request.key, sound);
	return sound;
}

/** Makes the sound of a clip. Null if the clip changed before it was done. */
export function prepareClipSound({
	element,
	sourceKey,
	source,
	isRequired = false,
}: {
	element: AudioCapableElement;
	sourceKey: string;
	source: Blob | AudioBuffer;
	isRequired?: boolean;
}): Promise<ClipSound | null> {
	const request = buildRequest({ element, sourceKey });
	// What was being made for the clip before it changed is of no use
	for (const job of jobs) {
		if (job.clipId !== element.id || job.key === request?.key) continue;
		if (!job.isRequired) job.isCancelled = true;
	}
	if (!request) return Promise.resolve(null);
	const done = getReadyClipSound({ element, sourceKey });
	if (done) return Promise.resolve(done);
	const same = jobs.find((job) => job.key === request.key && !job.isCancelled);
	if (same) {
		same.isRequired ||= isRequired;
		return same.promise;
	}

	let finish: Job["finish"] = () => {};
	const promise = new Promise<ClipSound | null>((resolve) => {
		finish = resolve;
	});
	jobs.push({
		...request,
		source,
		isRequired,
		isCancelled: false,
		promise,
		finish,
	});
	void work();
	return promise;
}

/** One at a time, since each takes a good part of the processor. */
async function work(): Promise<void> {
	if (isWorking) return;
	isWorking = true;
	while (jobs.length > 0) {
		const job = jobs[0];
		let sound: ClipSound | null = null;
		if (!job.isCancelled) {
			setProgress({ clipId: job.clipId, value: 0 });
			try {
				sound = await makeSound({ job });
				keep({ key: job.key, sound });
			} catch (error) {
				if (!job.isCancelled) {
					console.error("Failed to process the sound of a clip:", error);
				}
			}
			setProgress({ clipId: job.clipId, value: null });
		}
		jobs = jobs.filter((other) => other !== job);
		job.finish(sound);
	}
	isWorking = false;
}

async function makeSound({ job }: { job: Job }): Promise<ClipSound> {
	const buffer =
		job.source instanceof Blob
			? await decodeRange({ file: job.source, start: job.start, end: job.end })
			: cutRange({ buffer: job.source, start: job.start, end: job.end });
	return {
		start: job.start,
		buffer: await processSound({
			buffer,
			settings: job.settings,
			onProgress: (value) => {
				if (job.isCancelled) throw new Error("cancelled");
				setProgress({ clipId: job.clipId, value });
			},
		}),
	};
}

function keep({ key, sound }: { key: string; sound: ClipSound }) {
	ready.set(key, sound);
	let seconds = 0;
	for (const { buffer } of ready.values()) seconds += buffer.duration;
	for (const [oldest, { buffer }] of ready) {
		if (seconds <= MAX_KEPT_SECONDS || oldest === key) break;
		ready.delete(oldest);
		seconds -= buffer.duration;
	}
}

function cutRange({
	buffer,
	start,
	end,
}: {
	buffer: AudioBuffer;
	start: number;
	end: number;
}): AudioBuffer {
	const { sampleRate } = buffer;
	const from = Math.round(start * sampleRate);
	const to = Math.min(buffer.length, Math.round(end * sampleRate));
	const result = new AudioBuffer({
		length: Math.max(1, to - from),
		numberOfChannels: Math.min(2, buffer.numberOfChannels),
		sampleRate,
	});
	for (let channel = 0; channel < result.numberOfChannels; channel++) {
		result.copyToChannel(
			buffer.getChannelData(channel).slice(from, Math.max(from, to)),
			channel,
		);
	}
	return result;
}

/** Only the part that is used, as files can be hours long. */
async function decodeRange({
	file,
	start,
	end,
}: {
	file: Blob;
	start: number;
	end: number;
}): Promise<AudioBuffer> {
	const input = new Input({
		source: new BlobSource(file),
		formats: ALL_FORMATS,
	});
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new Error("No sound in the file");
		const chunks: Array<{ buffer: AudioBuffer; timestamp: number }> = [];
		for await (const chunk of new AudioBufferSink(track).buffers(start, end)) {
			chunks.push(chunk);
		}
		const last = chunks.at(-1);
		if (!last) throw new Error("No sound in this part of the file");

		const { sampleRate, numberOfChannels } = last.buffer;
		const lastEnd = last.timestamp + last.buffer.duration;
		const result = new AudioBuffer({
			length: Math.max(
				1,
				Math.round((Math.min(end, lastEnd) - start) * sampleRate),
			),
			numberOfChannels: Math.min(2, numberOfChannels),
			sampleRate,
		});
		for (const { buffer, timestamp } of chunks) {
			const offset = Math.round((timestamp - start) * sampleRate);
			if (offset >= result.length) continue;
			for (let channel = 0; channel < result.numberOfChannels; channel++) {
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
