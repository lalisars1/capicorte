import {
	ALL_FORMATS,
	BlobSource,
	EncodedAudioPacketSource,
	type EncodedPacket,
	EncodedPacketSink,
	EncodedVideoPacketSource,
	Input,
	Mp4OutputFormat,
	Output,
	StreamTarget,
	type StreamTargetChunk,
} from "mediabunny";

/** Collects a file in pieces that the browser can move out of memory. */
export class BlobCollector {
	private parts: { start: number; blob: Blob }[] = [];
	private size = 0;

	write({
		data,
		position,
	}: Pick<StreamTargetChunk, "data" | "position">): void {
		const blob = new Blob([data]);
		if (position === this.size) {
			this.parts.push({ start: position, blob });
			this.size += blob.size;
			return;
		}
		const end = position + blob.size;
		if (position > this.size) throw new Error("There is a gap in the file");
		// The writer goes back to fill in sizes: replace just those bytes
		this.parts = this.parts.flatMap((part) => {
			const partEnd = part.start + part.blob.size;
			if (partEnd <= position || part.start >= end) return [part];
			const pieces: { start: number; blob: Blob }[] = [];
			if (part.start < position) {
				pieces.push({
					start: part.start,
					blob: part.blob.slice(0, position - part.start),
				});
			}
			if (partEnd > end) {
				pieces.push({ start: end, blob: part.blob.slice(end - part.start) });
			}
			return pieces;
		});
		const index = this.parts.findIndex(({ start }) => start >= end);
		this.parts.splice(index < 0 ? this.parts.length : index, 0, {
			start: position,
			blob,
		});
		this.size = Math.max(this.size, end);
	}

	toBlob({ type }: { type: string }): Blob {
		return new Blob(
			this.parts.map(({ blob }) => blob),
			{ type },
		);
	}
}

interface Feed {
	next: EncodedPacket | null;
	advance: () => Promise<void>;
	close: () => void;
}

/** Puts picture and sound in one MP4 file, without encoding them again. */
export async function joinTracks({
	video,
	audio,
	seconds,
	onProgress,
}: {
	video?: Blob;
	audio?: Blob;
	seconds: number;
	onProgress?: (progress: number) => void;
}): Promise<Blob> {
	const collector = new BlobCollector();
	const output = new Output({
		format: new Mp4OutputFormat({ fastStart: false }),
		target: new StreamTarget(
			new WritableStream({ write: (chunk) => collector.write(chunk) }),
		),
	});
	const inputs: Input[] = [];
	const open = (file: Blob) => {
		const input = new Input({
			source: new BlobSource(file),
			formats: ALL_FORMATS,
		});
		inputs.push(input);
		return input;
	};

	const startFeed = async ({
		sink,
		add,
		close,
	}: {
		sink: EncodedPacketSink;
		add: (packet: EncodedPacket) => Promise<void>;
		close: () => void;
	}): Promise<Feed> => {
		const packets = sink.packets()[Symbol.asyncIterator]();
		const read = async () => {
			const { value, done } = await packets.next();
			return done || !value ? null : value;
		};
		const feed: Feed = {
			next: await read(),
			advance: async () => {
				// Sound can start slightly before zero, which MP4 cannot hold
				if (feed.next && feed.next.timestamp >= 0) await add(feed.next);
				feed.next = await read();
			},
			close,
		};
		return feed;
	};

	try {
		const starts: (() => Promise<Feed>)[] = [];
		if (video) {
			const track = await open(video).getPrimaryVideoTrack();
			const decoderConfig = await track?.getDecoderConfig();
			if (!track?.codec || !decoderConfig) throw new Error("formats");
			const source = new EncodedVideoPacketSource(track.codec);
			output.addVideoTrack(source, { rotation: track.rotation });
			starts.push(() =>
				startFeed({
					sink: new EncodedPacketSink(track),
					add: (packet) => source.add(packet, { decoderConfig }),
					close: () => source.close(),
				}),
			);
		}
		if (audio) {
			const track = await open(audio).getPrimaryAudioTrack();
			const decoderConfig = await track?.getDecoderConfig();
			if (!track?.codec || !decoderConfig) throw new Error("formats");
			const source = new EncodedAudioPacketSource(track.codec);
			output.addAudioTrack(source);
			starts.push(() =>
				startFeed({
					sink: new EncodedPacketSink(track),
					add: (packet) => source.add(packet, { decoderConfig }),
					close: () => source.close(),
				}),
			);
		}
		await output.start();

		// Always the track that is behind, so neither piles up in memory
		let feeds = await Promise.all(starts.map((start) => start()));
		let lastReport = 0;
		while (feeds.length > 0) {
			const feed = feeds.reduce((first, other) =>
				(other.next?.timestamp ?? 0) < (first.next?.timestamp ?? 0)
					? other
					: first,
			);
			if (!feed.next) {
				feed.close();
				feeds = feeds.filter((other) => other !== feed);
				continue;
			}
			const progress = Math.min(1, feed.next.timestamp / seconds);
			if (progress - lastReport > 0.01) {
				lastReport = progress;
				onProgress?.(progress);
			}
			await feed.advance();
		}
		await output.finalize();
		return collector.toBlob({ type: video ? "video/mp4" : "audio/mp4" });
	} finally {
		for (const input of inputs) input.dispose();
	}
}
