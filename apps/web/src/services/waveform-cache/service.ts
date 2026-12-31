"use client";

import { createAudioContext } from "@/media/audio";
import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from "mediabunny";
import {
	buildSourceWaveformSummary,
	buildStreamedWaveformSummary,
	type SourceWaveformSummary,
} from "@/media/waveform-summary";

interface GetSourceWaveformSummaryArgs {
	sourceKey: string;
	audioBuffer?: AudioBuffer;
	sourceFile?: File;
	audioUrl?: string;
}

export class WaveformCache {
	private summaries = new Map<string, Promise<SourceWaveformSummary>>();

	getSourceSummary({
		sourceKey,
		audioBuffer,
		sourceFile,
		audioUrl,
	}: GetSourceWaveformSummaryArgs): Promise<SourceWaveformSummary> {
		const existing = this.summaries.get(sourceKey);
		if (existing) {
			return existing;
		}

		const promise = this.buildSummary({
			sourceKey,
			audioBuffer,
			sourceFile,
			audioUrl,
		}).catch((error) => {
			this.summaries.delete(sourceKey);
			throw error;
		});

		this.summaries.set(sourceKey, promise);
		return promise;
	}

	clearSource({ sourceKey }: { sourceKey: string }): void {
		this.summaries.delete(sourceKey);
	}

	clearAll(): void {
		this.summaries.clear();
	}

	private async buildSummary({
		sourceKey,
		audioBuffer,
		sourceFile,
		audioUrl,
	}: GetSourceWaveformSummaryArgs): Promise<SourceWaveformSummary> {
		if (audioBuffer) {
			return buildSourceWaveformSummary({ sourceKey, buffer: audioBuffer });
		}

		// Videos can be many gigabytes: read only their sound, bit by bit
		if (sourceFile?.type.startsWith("video/")) {
			return this.buildVideoSummary({ sourceKey, sourceFile });
		}

		let arrayBuffer: ArrayBuffer | null = null;
		if (sourceFile) {
			arrayBuffer = await sourceFile.arrayBuffer();
		} else if (audioUrl) {
			const response = await fetch(audioUrl);
			if (!response.ok) {
				throw new Error(`Failed to fetch waveform source: ${response.status}`);
			}
			arrayBuffer = await response.arrayBuffer();
		}

		if (!arrayBuffer) {
			throw new Error(`No waveform source available for ${sourceKey}`);
		}

		const audioContext = createAudioContext();
		try {
			const buffer = await audioContext.decodeAudioData(arrayBuffer.slice(0));
			return buildSourceWaveformSummary({ sourceKey, buffer });
		} finally {
			void audioContext.close();
		}
	}

	private async buildVideoSummary({
		sourceKey,
		sourceFile,
	}: {
		sourceKey: string;
		sourceFile: File;
	}): Promise<SourceWaveformSummary> {
		const input = new Input({
			source: new BlobSource(sourceFile),
			formats: ALL_FORMATS,
		});
		try {
			const audioTrack = await input.getPrimaryAudioTrack();
			if (!audioTrack) {
				throw new Error(`No audio track in ${sourceKey}`);
			}
			return await buildStreamedWaveformSummary({
				sourceKey,
				sampleRate: audioTrack.sampleRate,
				chunks: new AudioBufferSink(audioTrack).buffers(),
			});
		} finally {
			input.dispose();
		}
	}
}

export const waveformCache = new WaveformCache();
