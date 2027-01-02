declare module "soundtouchjs" {
	export class SoundTouch {
		/** Reading them gives what is really used, with the pitch included. */
		tempo: number;
		rate: number;
		set pitchSemitones(value: number);
		readonly stretch: {
			/** In samples: the length of each piece and how far it may move. */
			readonly seekWindowLength: number;
			readonly seekLength: number;
		};
	}

	export class SimpleFilter {
		constructor(
			source: {
				/** Fills `target` with both channels and tells how many frames it had. */
				extract: (
					target: Float32Array,
					frames: number,
					position: number,
				) => number;
			},
			pipe: SoundTouch,
		);
		extract(target: Float32Array, frames: number): number;
	}
}
