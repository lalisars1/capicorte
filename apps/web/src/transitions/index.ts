import type { ImageElement, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, roundMediaTime, TICKS_PER_SECOND } from "@/wasm";
import { readRecipe, type TransitionRecipe } from "./custom/recipe";
import { GL_TRANSITIONS } from "./gl-transitions/shaders";

/** These move, cut or fade each clip on its own. */
export const LAYER_TRANSITIONS = [
	{ type: "dissolve", name: "Dissolver" },
	{ type: "fade", name: "Escurecer" },
	{ type: "slide", name: "Deslizar" },
	{ type: "zoom", name: "Zoom" },
	{ type: "wipe", name: "Cortina" },
] as const;

export type LayerTransitionType = (typeof LAYER_TRANSITIONS)[number]["type"];
/** These mix the pictures of the two clips pixel by pixel. */
export type MixTransitionType = keyof typeof GL_TRANSITIONS | "custom";
export type TransitionType = LayerTransitionType | MixTransitionType;

export interface TransitionOption {
	type: TransitionType;
	name: string;
}

export const TRANSITION_GROUPS: ReadonlyArray<{
	name: string;
	items: readonly TransitionOption[];
}> = [
	{ name: "Básicas", items: LAYER_TRANSITIONS },
	{
		name: "Movimento",
		items: [
			{ type: "cross-zoom", name: "Zoom rápido" },
			{ type: "whip-pan", name: "Chicote" },
			{ type: "camera-shake", name: "Tremida" },
			{ type: "swirl", name: "Redemoinho" },
		],
	},
	{
		name: "Digital e retrô",
		items: [
			{ type: "glitch-displace", name: "Falha digital" },
			{ type: "vhs-tracking", name: "Fita VHS" },
			{ type: "tv-turn-off", name: "TV desligando" },
			{ type: "pixelize", name: "Pixels" },
		],
	},
	{
		name: "Formas",
		items: [
			{ type: "circle-open", name: "Círculo" },
			{ type: "clock-wipe", name: "Relógio" },
			{ type: "heart-wipe", name: "Coração" },
			{ type: "window-blinds", name: "Persiana" },
			{ type: "random-squares", name: "Quadradinhos" },
		],
	},
	{
		name: "3D e papel",
		items: [
			{ type: "cube", name: "Cubo" },
			{ type: "book-flip", name: "Livro" },
			{ type: "doorway", name: "Porta" },
			{ type: "paper-tear", name: "Papel rasgado" },
		],
	},
	{
		name: "Luz e filme",
		items: [
			{ type: "film-burn", name: "Filme queimado" },
			{ type: "lens-flare", name: "Luz de lente" },
			{ type: "light-streaks", name: "Rastros de luz" },
		],
	},
	{
		name: "Natureza e impacto",
		items: [
			{ type: "ink-bleed", name: "Tinta" },
			{ type: "water-drop", name: "Gota d'água" },
			{ type: "ripple", name: "Ondas" },
			{ type: "shatter", name: "Vidro quebrado" },
		],
	},
];

export const TRANSITIONS = TRANSITION_GROUPS.flatMap(({ items }) => items);

export function isMixTransition(
	type: TransitionType,
): type is MixTransitionType {
	return type === "custom" || Object.hasOwn(GL_TRANSITIONS, type);
}

/** A kind of transition. Those of the user carry their own recipe. */
export interface TransitionChoice {
	type: TransitionType;
	/**
	 * A copy, so a project looks the same on other computers and after the
	 * original is changed or deleted.
	 */
	recipe?: TransitionRecipe;
}

/** Saved on the clip that comes in. It only plays while the two clips touch. */
export interface ClipTransition extends TransitionChoice {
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

export interface ActiveTransition extends ClipCut, TransitionChoice {
	startTime: number;
	duration: number;
}

export const MIN_TRANSITION_DURATION = TICKS_PER_SECOND / 10;
const MAX_TRANSITION_DURATION = TICKS_PER_SECOND * 5;
const DEFAULT_TRANSITION_DURATION = TICKS_PER_SECOND;

// Clips start on whole frames but may end between two of them, which leaves
// a gap smaller than a frame between clips that look joined.
const MAX_CUT_GAP = TICKS_PER_SECOND / 20;

export function getTransitionName({ type, recipe }: TransitionChoice): string {
	if (type === "custom") return recipe?.name ?? "";
	return TRANSITIONS.find((item) => item.type === type)?.name ?? "";
}

/** Null for what this version does not know. */
function readChoice({ type, recipe }: TransitionChoice): TransitionChoice | null {
	if (type === "custom") {
		const own = readRecipe(recipe);
		return own && { type, recipe: own };
	}
	return TRANSITIONS.some((option) => option.type === type) ? { type } : null;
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
		const choice = saved && readChoice(saved);
		if (!choice) return [];
		const duration = clampTransitionDuration({
			duration: saved.duration,
			maxDuration: cut.maxDuration,
		});
		return [
			{ ...cut, ...choice, duration, startTime: cut.time - duration / 2 },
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
	recipe,
}: TransitionChoice & { cut: ClipCut }): ClipTransition {
	return {
		type,
		...(recipe && { recipe }),
		duration: clampTransitionDuration({
			duration:
				cut.incoming.transitionIn?.duration ??
				(recipe?.overlay?.kind === "video"
					? recipe.overlay.duration * TICKS_PER_SECOND
					: DEFAULT_TRANSITION_DURATION),
			maxDuration: cut.maxDuration,
		}),
	};
}

export function withoutTransition<T extends TimelineElement>(element: T): T {
	return "transitionIn" in element
		? { ...element, transitionIn: undefined }
		: element;
}
