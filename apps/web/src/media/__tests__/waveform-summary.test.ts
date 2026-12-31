import { describe, expect, test } from "bun:test";
import { buildStreamedWaveformSummary } from "@/media/waveform-summary";

const chunk = (timestamp: number, ...channels: number[][]) => ({
	timestamp,
	buffer: {
		length: channels[0].length,
		numberOfChannels: channels.length,
		getChannelData: (channel: number) => Float32Array.from(channels[channel]),
	},
});

async function summarize(chunks: ReturnType<typeof chunk>[]) {
	const summary = await buildStreamedWaveformSummary({
		sourceKey: "media:a",
		sampleRate: 10,
		bucketSize: 2,
		chunks: (async function* () {
			yield* chunks;
		})(),
	});
	return {
		total: summary.totalSamples,
		peaks: [...summary.amplitudes].map((value) => Number(value.toFixed(2))),
	};
}

describe("waveform read in parts", () => {
	test("keeps the loudest channel of each bucket across parts", async () => {
		expect(
			await summarize([
				chunk(0, [0.1, -0.5, 0.2], [0, 0.3, 0.4]),
				chunk(0.3, [0.9, 0.1], [0, 0]),
			]),
		).toEqual({ total: 5, peaks: [0.5, 0.9, 0.1] });
	});

	test("leaves silence where the sound starts late and drops what is before zero", async () => {
		expect(await summarize([chunk(0.4, [0.7, 0.2])])).toEqual({
			total: 6,
			peaks: [0, 0, 0.7],
		});
		expect(await summarize([chunk(-0.2, [1, 1, 0.3, 0.1])])).toEqual({
			total: 2,
			peaks: [0.3],
		});
	});

	test("grows past its first size", async () => {
		const { total, peaks } = await summarize([
			chunk(0, Array(5000).fill(0.5)),
		]);
		expect([total, peaks.length, peaks[2499]]).toEqual([5000, 2500, 0.5]);
	});
});
