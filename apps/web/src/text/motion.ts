/**
 * How the letters of a text move. Everything depends only on the moment of the
 * clip, so the preview and the exported video always match.
 */

import type { TimelineElement } from "@/timeline";

export type TextMotionLevel = "letter" | "word" | "block";

export interface TextUnitState {
	/** In font sizes, so that it looks the same at any size. */
	x: number;
	y: number;
	scaleX: number;
	scaleY: number;
	/** In degrees. */
	rotate: number;
	opacity: number;
	/** In font sizes. */
	blur: number;
	/** Hides what is outside of the line. */
	isClipped?: boolean;
	color?: string;
	/** Another letter in the place of the right one. */
	text?: string;
}

interface Transition {
	level: TextMotionLevel;
	/** How much of the time goes to each letter or word. */
	share: number;
	/** `progress` goes from 0, still out of sight, to 1, in place. */
	resolve: (args: {
		progress: number;
		index: number;
		text: string;
	}) => Partial<TextUnitState>;
}

interface Loop {
	level: TextMotionLevel;
	resolve: (args: {
		seconds: number;
		index: number;
		count: number;
		/** 0 to 1, along the whole clip. */
		clipProgress: number;
		highlightColor: string;
	}) => Partial<TextUnitState>;
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const overshoot = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
/** Falls and bounces twice before it rests. */
function bounce(t: number): number {
	if (t < 0.5) return 4 * t * t;
	if (t < 0.8) return 1 - 0.25 * (1 - ((t - 0.65) / 0.15) ** 2);
	return 1 - 0.06 * (1 - ((t - 0.9) / 0.1) ** 2);
}
const soon = (t: number) => Math.min(1, t * 2.5);

/** Always the same for the same number. */
export function pseudoRandom(seed: number): number {
	const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
	return value - Math.floor(value);
}

const SCRAMBLE_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&?";

export const TEXT_TRANSITIONS = {
	fade: {
		level: "letter",
		share: 0.5,
		resolve: ({ progress }) => ({ opacity: progress }),
	},
	typewriter: {
		level: "letter",
		share: 0,
		resolve: ({ progress }) => ({ opacity: progress < 1 ? 0 : 1 }),
	},
	rise: {
		level: "letter",
		share: 0.5,
		resolve: ({ progress }) => ({
			y: (1 - easeOut(progress)) * 0.8,
			opacity: soon(progress),
		}),
	},
	drop: {
		level: "letter",
		share: 0.6,
		resolve: ({ progress }) => ({
			y: (bounce(progress) - 1) * 1.6,
			opacity: soon(progress),
		}),
	},
	pop: {
		level: "letter",
		share: 0.5,
		resolve: ({ progress }) => {
			const scale = Math.max(0, overshoot(progress));
			return { scaleX: scale, scaleY: scale, opacity: soon(progress) };
		},
	},
	words: {
		level: "word",
		share: 0.4,
		resolve: ({ progress }) => {
			const scale = Math.max(0, overshoot(progress));
			return { scaleX: scale, scaleY: scale, opacity: soon(progress) };
		},
	},
	slide: {
		level: "word",
		share: 0.6,
		resolve: ({ progress }) => ({
			x: (easeOut(progress) - 1) * 2,
			opacity: soon(progress),
		}),
	},
	reveal: {
		level: "word",
		share: 0.6,
		resolve: ({ progress }) => ({
			y: (1 - easeOut(progress)) * 1.3,
			isClipped: progress < 1,
		}),
	},
	blur: {
		level: "letter",
		share: 0.6,
		resolve: ({ progress }) => ({
			blur: (1 - easeOut(progress)) * 0.4,
			opacity: progress,
		}),
	},
	zoom: {
		level: "block",
		share: 1,
		resolve: ({ progress }) => {
			const scale = 1 + (1 - easeOut(progress)) * 2;
			return { scaleX: scale, scaleY: scale, opacity: soon(progress) };
		},
	},
	flip: {
		level: "letter",
		share: 0.5,
		resolve: ({ progress }) => ({
			scaleY: Math.max(0, overshoot(progress)),
			opacity: soon(progress),
		}),
	},
	spin: {
		level: "letter",
		share: 0.5,
		resolve: ({ progress }) => {
			const eased = easeOut(progress);
			return {
				rotate: (eased - 1) * 180,
				scaleX: eased,
				scaleY: eased,
				opacity: soon(progress),
			};
		},
	},
	scramble: {
		level: "letter",
		share: 0.7,
		resolve: ({ progress, index, text }) => {
			if (progress >= 1 || !text.trim()) return {};
			const step = Math.floor(progress * 10);
			const pick = pseudoRandom(index * 31 + step);
			return {
				opacity: soon(progress),
				text: SCRAMBLE_LETTERS[Math.floor(pick * SCRAMBLE_LETTERS.length)],
			};
		},
	},
} satisfies Record<string, Transition>;

export type TextTransitionType = keyof typeof TEXT_TRANSITIONS;

const wave = (seconds: number, index = 0) =>
	Math.sin(seconds * Math.PI * 2 * 0.8 - index * 0.5);

export const TEXT_LOOPS = {
	wave: {
		level: "letter",
		resolve: ({ seconds, index }) => ({ y: wave(seconds, index) * 0.16 }),
	},
	jump: {
		level: "letter",
		resolve: ({ seconds, index }) => ({
			y: -Math.max(0, wave(seconds, index)) * 0.35,
		}),
	},
	float: {
		level: "block",
		resolve: ({ seconds }) => ({ y: wave(seconds * 0.5) * 0.14 }),
	},
	pulse: {
		level: "block",
		resolve: ({ seconds }) => {
			const scale = 1 + wave(seconds) * 0.07;
			return { scaleX: scale, scaleY: scale };
		},
	},
	swing: {
		level: "block",
		resolve: ({ seconds }) => ({ rotate: wave(seconds * 0.75) * 5 }),
	},
	shake: {
		level: "block",
		resolve: ({ seconds }) => {
			const step = Math.floor(seconds * 15);
			return {
				x: (pseudoRandom(step) - 0.5) * 0.12,
				y: (pseudoRandom(step + 500) - 0.5) * 0.12,
				rotate: (pseudoRandom(step + 900) - 0.5) * 3,
			};
		},
	},
	flicker: {
		level: "block",
		resolve: ({ seconds }) => {
			const isOff = pseudoRandom(Math.floor(seconds * 12)) < 0.18;
			return { opacity: isOff ? 0.25 : 1 };
		},
	},
	// Its colored copies are made by the drawing itself
	glitch: {
		level: "block",
		resolve: ({ seconds }) => ({ x: getGlitchShift({ seconds }) * 0.5 }),
	},
	rainbow: {
		level: "letter",
		resolve: ({ seconds, index }) => {
			const hue = (((index * 24 - seconds * 120) % 360) + 360) % 360;
			return { color: `hsl(${Math.round(hue)} 95% 62%)` };
		},
	},
	highlight: {
		level: "word",
		resolve: ({ index, count, clipProgress, highlightColor }) => {
			const current = Math.min(count - 1, Math.floor(clipProgress * count));
			if (index !== current) return {};
			return { color: highlightColor, scaleX: 1.08, scaleY: 1.08 };
		},
	},
} satisfies Record<string, Loop>;

export type TextLoopType = keyof typeof TEXT_LOOPS;

/** How far apart the colors are, in font sizes. It jumps now and then. */
export function getGlitchShift({ seconds }: { seconds: number }): number {
	const step = Math.floor(seconds * 12);
	const strength = pseudoRandom(step) < 0.35 ? 0.16 : 0.035;
	return (pseudoRandom(step + 70) < 0.5 ? -1 : 1) * strength;
}

export interface TextMotion {
	transition: {
		type: TextTransitionType;
		/** 0 to 1, where 1 is the text in place. */
		progress: number;
		isLeaving: boolean;
	} | null;
	loop: {
		type: TextLoopType;
		seconds: number;
		clipProgress: number;
		highlightColor: string;
	} | null;
}

function isTransition(type: unknown): type is TextTransitionType {
	return typeof type === "string" && Object.hasOwn(TEXT_TRANSITIONS, type);
}

function isLoop(type: unknown): type is TextLoopType {
	return typeof type === "string" && Object.hasOwn(TEXT_LOOPS, type);
}

const readNumber = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** Null while nothing moves, so that the same picture can be used again. */
export function resolveTextMotion({
	params,
	seconds,
	duration,
	trimStart = 0,
}: {
	params: Record<string, unknown>;
	seconds: number;
	duration: number;
	/** What a cut took from the start, so that a movement goes on after it. */
	trimStart?: number;
}): TextMotion | null {
	const entry = params["animation.in"];
	const exit = params["animation.out"];
	const loop = params["animation.loop"];
	let entrySeconds = isTransition(entry)
		? Math.max(0, readNumber(params["animation.inDuration"], 1))
		: 0;
	let exitSeconds = isTransition(exit)
		? Math.max(0, readNumber(params["animation.outDuration"], 0.6))
		: 0;
	// Both have to fit in a short clip
	const fit = Math.min(1, duration / (entrySeconds + exitSeconds || 1));
	entrySeconds *= fit;
	exitSeconds *= fit;

	let transition: TextMotion["transition"] = null;
	if (isTransition(entry) && seconds < entrySeconds) {
		transition = {
			type: entry,
			progress: Math.max(0, seconds / entrySeconds),
			isLeaving: false,
		};
	} else if (isTransition(exit) && seconds > duration - exitSeconds) {
		transition = {
			type: exit,
			progress: Math.max(0, (duration - seconds) / exitSeconds),
			isLeaving: true,
		};
	}
	if (!transition && !isLoop(loop)) return null;

	return {
		transition,
		loop: isLoop(loop)
			? {
					type: loop,
					seconds:
						(seconds + trimStart) * readNumber(params["animation.speed"], 1),
					clipProgress: duration > 0 ? seconds / duration : 0,
					highlightColor: String(
						params["animation.highlightColor"] ?? "#ffd400",
					),
				}
			: null,
	};
}

/** The part of the movement that belongs to one letter or word. */
export function getUnitProgress({
	progress,
	isLeaving,
	share,
	index,
	count,
}: {
	progress: number;
	isLeaving: boolean;
	share: number;
	index: number;
	count: number;
}): number {
	// The first to come is also the first to go, except when it is erased
	const order = isLeaving && share > 0 ? count - 1 - index : index;
	if (share === 0) return progress * count >= order + (isLeaving ? 1 : 0) ? 1 : 0;
	const start = count > 1 ? (order / (count - 1)) * (1 - share) : 0;
	return Math.min(1, Math.max(0, (progress - start) / share));
}

/** A text cut in two must not leave and come back in the middle. */
export function withoutTextMotion<TElement extends TimelineElement>({
	element,
	side,
}: {
	element: TElement;
	side: "in" | "out";
}): TElement {
	const key = `animation.${side}`;
	if (element.type !== "text" || !isTransition(element.params[key])) {
		return element;
	}
	return { ...element, params: { ...element.params, [key]: "none" } };
}
