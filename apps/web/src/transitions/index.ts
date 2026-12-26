import type { ImageElement, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, roundMediaTime, TICKS_PER_SECOND } from "@/wasm";

export const TRANSITIONS = [
	{ type: "dissolve", name: "Dissolver" },
	{ type: "fade", name: "Escurecer" },
	{ type: "slide", name: "Deslizar" },
	{ type: "zoom", name: "Zoom" },
	{ type: "wipe", name: "Cortina" },
] as const;

export type TransitionType = (typeof TRANSITIONS)[number]["type"];

/** Saved on the clip that comes in. It only plays while the two clips touch. */
export interface ClipTransition {
	type: TransitionType;
	duration: MediaTime;
}

export type TransitionClip = VideoElement | ImageElement;

/** The point where two clips of the same track touch. */
export interface ClipCut {
	outgoing: TransitionClip;
	incoming: TransitionClip;
	time: number;
	maxDuration: number;
}

export interface ActiveTransition extends ClipCut {
	type: TransitionType;
	startTime: number;
	duration: number;
}

export const MIN_TRANSITION_DURATION = TICKS_PER_SECOND / 10;
const MAX_TRANSITION_DURATION = TICKS_PER_SECOND * 5;
const DEFAULT_TRANSITION_DURATION = TICKS_PER_SECOND;

// Clips start on whole frames but may end between two of them, which leaves
// a gap smaller than a frame between clips that look joined.
const MAX_CUT_GAP = TICKS_PER_SECOND / 20;

export function getTransitionName({ type }: { type: TransitionType }): string {
	return TRANSITIONS.find((item) => item.type === type)?.name ?? "";
}

function isTransitionClip(element: TimelineElement): element is TransitionClip {
	return element.type === "video" || element.type === "image";
}

export function findCuts({
	elements,
}: {
	elements: readonly TimelineElement[];
}): ClipCut[] {
	const clips = elements
		.filter(isTransitionClip)
		.sort((a, b) => a.startTime - b.startTime);
	const cuts: ClipCut[] = [];
	for (let index = 1; index < clips.length; index++) {
		const outgoing = clips[index - 1];
		const incoming = clips[index];
		const gap = incoming.startTime - (outgoing.startTime + outgoing.duration);
		if (Math.abs(gap) > MAX_CUT_GAP) continue;
		cuts.push({
			outgoing,
			incoming,
			time: incoming.startTime,
			// Half of it plays over each clip, so the transitions at both ends of
			// a clip never meet
			maxDuration: Math.min(
				outgoing.duration,
				incoming.duration,
				MAX_TRANSITION_DURATION,
			),
		});
	}
	return cuts;
}

export function findTransitions({
	elements,
}: {
	elements: readonly TimelineElement[];
}): ActiveTransition[] {
	return findCuts({ elements }).flatMap((cut) => {
		const saved = cut.incoming.transitionIn;
		if (!saved || !TRANSITIONS.some(({ type }) => type === saved.type)) {
			return [];
		}
		const duration = clampTransitionDuration({
			duration: saved.duration,
			maxDuration: cut.maxDuration,
		});
		return [
			{ ...cut, type: saved.type, duration, startTime: cut.time - duration / 2 },
		];
	});
}

export function clampTransitionDuration({
	duration,
	maxDuration,
}: {
	duration: number;
	maxDuration: number;
}): MediaTime {
	return roundMediaTime({
		time: Math.min(Math.max(duration, MIN_TRANSITION_DURATION), maxDuration),
	});
}

/** Changing the kind of a transition keeps its duration. */
export function buildTransition({
	cut,
	type,
}: {
	cut: ClipCut;
	type: TransitionType;
}): ClipTransition {
	return {
		type,
		duration: clampTransitionDuration({
			duration:
				cut.incoming.transitionIn?.duration ?? DEFAULT_TRANSITION_DURATION,
			maxDuration: cut.maxDuration,
		}),
	};
}

export function withoutTransition<T extends TimelineElement>(element: T): T {
	return "transitionIn" in element
		? { ...element, transitionIn: undefined }
		: element;
}
