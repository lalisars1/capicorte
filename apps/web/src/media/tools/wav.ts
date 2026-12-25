type WavSource = Pick<
	AudioBuffer,
	"numberOfChannels" | "sampleRate" | "length" | "getChannelData"
>;

export function encodeWav({ buffer }: { buffer: WavSource }): Blob {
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
