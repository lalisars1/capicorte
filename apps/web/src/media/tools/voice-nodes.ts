/** Equalizer and compressor that bring a voice forward. */
export function buildVoiceNodes({
	context,
	boost,
}: {
	context: BaseAudioContext;
	/** 0 to 1 */
	boost: number;
}): AudioNode[] {
	if (boost <= 0) return [];
	return [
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
	];
}
