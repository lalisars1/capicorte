/** Sound effects made by the app itself: they work offline and have no license. */

export const SOUND_SAMPLE_RATE = 44100;

const TAU = Math.PI * 2;
const PEAK = 0.8;
const FADE_SECONDS = 0.008;

type Voice = (time: number) => number;

export interface LibrarySound {
	id: string;
	name: string;
	category: string;
	keywords: string;
	seconds: number;
	/** Called once per rendering, so voices can keep their own state. */
	create: () => Voice;
}

/** Repeatable noise, so a sound is always the same. */
function createNoise(seed = 1): () => number {
	let state = seed;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 2147483648 - 1;
	};
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const decay = (time: number, speed: number) =>
	time < 0 ? 0 : Math.exp(-time * speed);
const sine = (phase: number) => Math.sin(phase * TAU);
const square = (phase: number) => Math.tanh(4 * sine(phase));
const saw = (phase: number) => 2 * (phase - Math.floor(phase + 0.5));

/** Oscillator whose pitch can change over time. */
function createOscillator({
	frequency,
	shape = sine,
}: {
	frequency: number | Voice;
	shape?: (phase: number) => number;
}): Voice {
	let phase = 0;
	return (time) => {
		phase +=
			(typeof frequency === "number" ? frequency : frequency(time)) /
			SOUND_SAMPLE_RATE;
		return shape(phase);
	};
}

/** Noise around a pitch. "low" keeps what is below it, "band" what is near. */
function createFilteredNoise({
	cutoff,
	mode = "low",
	resonance = 0.7,
	seed,
}: {
	cutoff: number | Voice;
	mode?: "low" | "band" | "high";
	resonance?: number;
	seed?: number;
}): Voice {
	const noise = createNoise(seed);
	let low = 0;
	let band = 0;
	return (time) => {
		const frequency = typeof cutoff === "number" ? cutoff : cutoff(time);
		const f =
			2 * Math.sin((Math.PI * Math.min(frequency, 7000)) / SOUND_SAMPLE_RATE);
		const high = noise() - low - band / resonance;
		band += f * high;
		low += f * band;
		return mode === "low" ? low : mode === "band" ? band : high;
	};
}

/** Tones that ring together, each fading at its own speed. */
function createBell({
	frequency,
	partials,
	speed,
}: {
	frequency: number;
	partials: number[];
	speed: number;
}): Voice {
	return (time) =>
		partials.reduce(
			(sum, partial, index) =>
				sum +
				(sine(frequency * partial * time) * decay(time, speed * (1 + index))) /
					(index + 1),
			0,
		);
}

function createNotes({
	notes,
	shape,
	speed,
}: {
	notes: { at: number; frequency: number }[];
	shape: (phase: number) => number;
	speed: number;
}): Voice {
	return (time) =>
		notes.reduce(
			(sum, { at, frequency }) =>
				time < at
					? sum
					: sum + shape(frequency * (time - at)) * decay(time - at, speed),
			0,
		);
}

/** Many short hits of noise. */
function createHits({
	times,
	speed,
	cutoff,
	mode,
	level = () => 1,
}: {
	times: number[];
	speed: number;
	cutoff: number;
	mode: "low" | "band" | "high";
	level?: (at: number, index: number) => number;
}): Voice {
	const noise = createFilteredNoise({ cutoff, mode });
	const sorted = times
		.map((at, index) => ({ at, level: level(at, index) }))
		.sort((a, b) => a.at - b.at);
	let next = 0;
	let envelope = 0;
	const fade = Math.exp(-speed / SOUND_SAMPLE_RATE);
	return (time) => {
		envelope *= fade;
		while (next < sorted.length && sorted[next].at <= time) {
			envelope += sorted[next].level;
			next++;
		}
		return noise(time) * envelope;
	};
}

function randomTimes({
	count,
	seconds,
	seed,
}: {
	count: number;
	seconds: number;
	seed: number;
}): number[] {
	const noise = createNoise(seed);
	return Array.from({ length: count }, () => ((noise() + 1) / 2) * seconds);
}

function mix(...voices: [level: number, voice: Voice][]): Voice {
	return (time) =>
		voices.reduce((sum, [level, voice]) => sum + level * voice(time), 0);
}

function shaped(voice: Voice, envelope: Voice): Voice {
	return (time) => voice(time) * envelope(time);
}

const TRANSITIONS = "Transições";
const ALERTS = "Avisos";
const IMPACTS = "Impactos";
const FUN = "Divertidos";
const AMBIENCE = "Ambiente";

export const SOUND_LIBRARY: LibrarySound[] = [
	{
		id: "whoosh",
		name: "Whoosh",
		category: TRANSITIONS,
		keywords: "passagem vento rápido",
		seconds: 0.7,
		create: () =>
			shaped(
				createFilteredNoise({
					cutoff: (t) => 300 + 2600 * Math.sin((Math.PI * t) / 0.7) ** 2,
					mode: "band",
					resonance: 1.6,
				}),
				(t) => Math.sin((Math.PI * t) / 0.7) ** 2,
			),
	},
	{
		id: "swish",
		name: "Swish rápido",
		category: TRANSITIONS,
		keywords: "passagem corte espada",
		seconds: 0.28,
		create: () =>
			shaped(
				createFilteredNoise({
					cutoff: (t) => 1500 + 14000 * t,
					mode: "band",
					resonance: 2,
				}),
				(t) => Math.sin((Math.PI * t) / 0.28) ** 2,
			),
	},
	{
		id: "riser",
		name: "Subida de tensão",
		category: TRANSITIONS,
		keywords: "riser crescendo suspense",
		seconds: 3,
		create: () =>
			shaped(
				mix(
					[
						0.5,
						createFilteredNoise({
							cutoff: (t) => 200 + 5000 * (t / 3) ** 2,
							mode: "band",
							resonance: 2,
						}),
					],
					[
						0.35,
						createOscillator({
							frequency: (t) => 110 * 2 ** ((t / 3) * 3),
							shape: saw,
						}),
					],
				),
				(t) => (t / 3) ** 2,
			),
	},
	{
		id: "drop",
		name: "Queda grave",
		category: TRANSITIONS,
		keywords: "drop descida",
		seconds: 1.4,
		create: () =>
			shaped(
				createOscillator({ frequency: (t) => 35 + 600 * decay(t, 3.5) }),
				(t) => decay(t, 1.6),
			),
	},
	{
		id: "rewind",
		name: "Rebobinar",
		category: TRANSITIONS,
		keywords: "fita voltar rewind",
		seconds: 1.1,
		create: () =>
			shaped(
				createOscillator({
					frequency: (t) => 500 + 1300 * t + 350 * sine(17 * t),
					shape: saw,
				}),
				(t) => 0.6 + 0.4 * sine(24 * t),
			),
	},
	{
		id: "ding",
		name: "Ding",
		category: ALERTS,
		keywords: "campainha ideia sininho",
		seconds: 1.6,
		create: () =>
			createBell({ frequency: 1320, partials: [1, 2.76, 5.4], speed: 3.2 }),
	},
	{
		id: "bell",
		name: "Sino",
		category: ALERTS,
		keywords: "igreja badalada",
		seconds: 3.5,
		create: () =>
			createBell({
				frequency: 330,
				partials: [1, 1.19, 2, 2.74, 3.76],
				speed: 0.9,
			}),
	},
	{
		id: "notification",
		name: "Notificação",
		category: ALERTS,
		keywords: "mensagem celular",
		seconds: 0.9,
		create: () =>
			createNotes({
				notes: [
					{ at: 0, frequency: 880 },
					{ at: 0.13, frequency: 1318.5 },
				],
				shape: sine,
				speed: 6,
			}),
	},
	{
		id: "correct",
		name: "Acerto",
		category: ALERTS,
		keywords: "certo correto vitória",
		seconds: 1.1,
		create: () =>
			createNotes({
				notes: [
					{ at: 0, frequency: 523.25 },
					{ at: 0.1, frequency: 659.25 },
					{ at: 0.2, frequency: 783.99 },
					{ at: 0.3, frequency: 1046.5 },
				],
				shape: sine,
				speed: 5,
			}),
	},
	{
		id: "wrong",
		name: "Erro",
		category: ALERTS,
		keywords: "errado buzzer falha",
		seconds: 0.75,
		create: () =>
			shaped(createOscillator({ frequency: 130, shape: saw }), (t) =>
				t < 0.2 || (t > 0.3 && t < 0.72) ? 1 : 0,
			),
	},
	{
		id: "censor",
		name: "Bip de censura",
		category: ALERTS,
		keywords: "beep palavrão",
		seconds: 0.8,
		create: () => createOscillator({ frequency: 1000 }),
	},
	{
		id: "siren",
		name: "Sirene",
		category: ALERTS,
		keywords: "polícia alarme ambulância",
		seconds: 3,
		create: () =>
			createOscillator({
				frequency: (t) => 900 + 350 * sine(t / 1.5 - 0.25),
				shape: square,
			}),
	},
	{
		id: "impact",
		name: "Impacto",
		category: IMPACTS,
		keywords: "batida grave boom hit",
		seconds: 1.6,
		create: () =>
			mix(
				[
					1,
					shaped(
						createOscillator({ frequency: (t) => 38 + 110 * decay(t, 14) }),
						(t) => decay(t, 3),
					),
				],
				[
					0.8,
					shaped(createFilteredNoise({ cutoff: 900 }), (t) => decay(t, 16)),
				],
			),
	},
	{
		id: "explosion",
		name: "Explosão",
		category: IMPACTS,
		keywords: "bomba boom",
		seconds: 2.8,
		create: () =>
			shaped(
				mix(
					[
						1,
						createFilteredNoise({ cutoff: (t) => 90 + 2600 * decay(t, 3.2) }),
					],
					[
						0.6,
						createOscillator({ frequency: (t) => 30 + 60 * decay(t, 5) }),
					],
				),
				(t) => clamp01(t * 200) * decay(t, 1.7),
			),
	},
	{
		id: "punch",
		name: "Soco",
		category: IMPACTS,
		keywords: "luta tapa pancada",
		seconds: 0.35,
		create: () =>
			mix(
				[
					1,
					shaped(
						createOscillator({ frequency: (t) => 60 + 180 * decay(t, 40) }),
						(t) => decay(t, 18),
					),
				],
				[
					1.2,
					shaped(createFilteredNoise({ cutoff: 2200 }), (t) => decay(t, 45)),
				],
			),
	},
	{
		id: "thunder",
		name: "Trovão",
		category: IMPACTS,
		keywords: "raio tempestade chuva",
		seconds: 4.5,
		create: () => {
			const rumble = createFilteredNoise({
				cutoff: (t) => 60 + 700 * decay(t, 1.3),
			});
			const wobble = createFilteredNoise({ cutoff: 5, seed: 9 });
			return (t) =>
				rumble(t) *
				clamp01(t * 30) *
				decay(t, 0.8) *
				clamp01(0.6 + 40 * Math.abs(wobble(t)));
		},
	},
	{
		id: "drum-roll",
		name: "Rufar de tambor",
		category: IMPACTS,
		keywords: "suspense circo caixa",
		seconds: 2.6,
		create: () =>
			mix(
				[
					1,
					createHits({
						times: Array.from({ length: 46 }, (_, i) => i / 23),
						speed: 35,
						cutoff: 2600,
						mode: "band",
						level: (at) => 0.25 + 0.35 * (at / 2),
					}),
				],
				[
					1,
					createHits({ times: [2.02], speed: 9, cutoff: 3200, mode: "band" }),
				],
				[
					0.7,
					shaped(createOscillator({ frequency: 95 }), (t) =>
						decay(t - 2.02, 9),
					),
				],
			),
	},
	{
		id: "pop",
		name: "Pop",
		category: FUN,
		keywords: "bolha estouro aparecer",
		seconds: 0.14,
		create: () =>
			shaped(
				createOscillator({ frequency: (t) => 350 + 9000 * t }),
				(t) => clamp01(t * 400) * decay(t, 32),
			),
	},
	{
		id: "click",
		name: "Clique",
		category: FUN,
		keywords: "mouse botão",
		seconds: 0.08,
		create: () =>
			createHits({
				times: [0, 0.035],
				speed: 380,
				cutoff: 3500,
				mode: "band",
				level: (_, index) => (index === 0 ? 1 : 0.6),
			}),
	},
	{
		id: "coin",
		name: "Moeda",
		category: FUN,
		keywords: "jogo dinheiro ponto",
		seconds: 0.8,
		create: () =>
			shaped(
				createOscillator({
					frequency: (t) => (t < 0.08 ? 987.8 : 1318.5),
					shape: square,
				}),
				(t) => decay(t - 0.08, 5) || 1,
			),
	},
	{
		id: "power-up",
		name: "Super poder",
		category: FUN,
		keywords: "jogo power up nível",
		seconds: 0.9,
		create: () =>
			shaped(
				createOscillator({
					frequency: (t) => 260 * 2 ** (Math.floor(t / 0.075) / 4),
					shape: square,
				}),
				(t) => 1 - t / 0.9,
			),
	},
	{
		id: "laser",
		name: "Laser",
		category: FUN,
		keywords: "tiro nave jogo",
		seconds: 0.4,
		create: () =>
			shaped(
				createOscillator({
					frequency: (t) => 150 + 2200 * decay(t, 11),
					shape: square,
				}),
				(t) => decay(t, 7),
			),
	},
	{
		id: "boing",
		name: "Boing",
		category: FUN,
		keywords: "mola pulo desenho",
		seconds: 1,
		create: () =>
			shaped(
				createOscillator({
					frequency: (t) => 190 + 90 * t + 110 * decay(t, 2.5) * sine(13 * t),
					shape: (phase) => sine(phase) + 0.3 * sine(3 * phase),
				}),
				(t) => clamp01(t * 200) * decay(t, 3.5),
			),
	},
	{
		id: "horn",
		name: "Buzina",
		category: FUN,
		keywords: "carro trânsito",
		seconds: 0.9,
		create: () =>
			mix(
				[0.5, createOscillator({ frequency: 415, shape: saw })],
				[0.5, createOscillator({ frequency: 523, shape: saw })],
			),
	},
	{
		id: "tada",
		name: "Tcharam",
		category: FUN,
		keywords: "tada surpresa revelação",
		seconds: 1.7,
		create: () => {
			const chord = mix(
				...[261.6, 329.6, 392, 523.3].map(
					(frequency): [number, Voice] => [
						0.25,
						createOscillator({ frequency, shape: saw }),
					],
				),
			);
			return shaped(chord, (t) =>
				t < 0.16 ? decay(t, 6) : t < 0.2 ? 0 : decay(t - 0.2, 2),
			);
		},
	},
	{
		id: "sad",
		name: "Fracasso",
		category: FUN,
		keywords: "triste perdeu trombone uá",
		seconds: 2.3,
		create: () => {
			const notes = [311, 293.7, 277.2, 261.6];
			return shaped(
				createOscillator({
					frequency: (t) => {
						const index = Math.min(3, Math.floor(t / 0.4));
						return notes[index] * (1 + (index === 3 ? 0.03 * sine(6 * t) : 0));
					},
					shape: saw,
				}),
				(t) => {
					const at = t < 1.2 ? t % 0.4 : t - 1.2;
					return clamp01(at * 40) * decay(at, t < 1.2 ? 3 : 1.8);
				},
			);
		},
	},
	{
		id: "shutter",
		name: "Foto (câmera)",
		category: FUN,
		keywords: "obturador flash fotografia",
		seconds: 0.3,
		create: () =>
			createHits({
				times: [0, 0.03, 0.14],
				speed: 90,
				cutoff: 4200,
				mode: "band",
				level: (_, index) => [1, 0.5, 0.8][index],
			}),
	},
	{
		id: "typing",
		name: "Digitação",
		category: FUN,
		keywords: "teclado escrever",
		seconds: 2,
		create: () =>
			createHits({
				times: Array.from(
					{ length: 17 },
					(_, i) => i * 0.115 + 0.03 * sine(i * 0.37),
				),
				speed: 170,
				cutoff: 2800,
				mode: "band",
				level: (_, index) => 0.6 + 0.4 * sine(index * 0.29) ** 2,
			}),
	},
	{
		id: "heartbeat",
		name: "Coração",
		category: AMBIENCE,
		keywords: "batimento tensão suspense",
		seconds: 3.2,
		create: () =>
			shaped(
				createOscillator({ frequency: 55 }),
				(t) => decay(t % 0.8, 14) + 0.7 * decay((t % 0.8) - 0.22, 14),
			),
	},
	{
		id: "clock",
		name: "Tique-taque",
		category: AMBIENCE,
		keywords: "relógio tempo",
		seconds: 4,
		create: () =>
			mix(
				[
					1,
					createHits({
						times: [0, 1, 2, 3],
						speed: 130,
						cutoff: 3600,
						mode: "band",
					}),
				],
				[
					1,
					createHits({
						times: [0.5, 1.5, 2.5, 3.5],
						speed: 130,
						cutoff: 2300,
						mode: "band",
					}),
				],
			),
	},
	{
		id: "applause",
		name: "Aplausos",
		category: AMBIENCE,
		keywords: "palmas plateia público",
		seconds: 4,
		create: () =>
			createHits({
				times: randomTimes({ count: 700, seconds: 3.9, seed: 5 }),
				speed: 120,
				cutoff: 1700,
				mode: "band",
				level: (at, index) =>
					(0.4 + 0.6 * ((index * 7) % 10) * 0.1) *
					clamp01(at * 2.5) *
					clamp01((3.9 - at) / 1.6),
			}),
	},
	{
		id: "rain",
		name: "Chuva",
		category: AMBIENCE,
		keywords: "água tempestade natureza",
		seconds: 8,
		create: () =>
			mix(
				[0.16, createFilteredNoise({ cutoff: 1800, mode: "high" })],
				[
					0.5,
					createHits({
						times: randomTimes({ count: 900, seconds: 8, seed: 3 }),
						speed: 260,
						cutoff: 3200,
						mode: "band",
						level: (_, index) => 0.2 + 0.08 * (index % 10),
					}),
				],
			),
	},
	{
		id: "wind",
		name: "Vento",
		category: AMBIENCE,
		keywords: "natureza frio",
		seconds: 8,
		create: () =>
			shaped(
				createFilteredNoise({
					cutoff: (t) => 420 + 200 * sine(t * 0.25) + 90 * sine(t * 0.62),
					mode: "band",
					resonance: 5,
				}),
				(t) => 0.65 + 0.35 * sine(t * 0.25),
			),
	},
	{
		id: "static",
		name: "Chiado de TV",
		category: AMBIENCE,
		keywords: "estática sem sinal ruído",
		seconds: 2,
		create: () => createNoise(4),
	},
	{
		id: "suspense",
		name: "Suspense",
		category: AMBIENCE,
		keywords: "terror medo tensão",
		seconds: 6,
		create: () =>
			shaped(
				mix(
					[0.5, createOscillator({ frequency: 55, shape: saw })],
					[0.5, createOscillator({ frequency: 58.3, shape: saw })],
					[
						0.25,
						createOscillator({
							frequency: (t) => 233 + 3 * sine(5 * t),
						}),
					],
					[0.2, createOscillator({ frequency: 329.6 })],
				),
				(t) => clamp01(t / 2.5) * clamp01((6 - t) / 1.5),
			),
	},
];

/** Samples between -1 and 1, all sounds with the same peak. */
export function renderLibrarySound(sound: LibrarySound): Float32Array {
	const samples = new Float32Array(
		Math.round(sound.seconds * SOUND_SAMPLE_RATE),
	);
	const voice = sound.create();
	let peak = 0;
	for (let i = 0; i < samples.length; i++) {
		samples[i] = voice(i / SOUND_SAMPLE_RATE);
		peak = Math.max(peak, Math.abs(samples[i]));
	}

	// Without a short fade, the ends would click
	const fade = Math.round(FADE_SECONDS * SOUND_SAMPLE_RATE);
	const gain = peak > 0 ? PEAK / peak : 0;
	for (let i = 0; i < samples.length; i++) {
		samples[i] *= gain * Math.min(1, (samples.length - 1 - i) / fade);
	}
	return samples;
}
