import { readOverlay, type RecipeOverlay } from "./overlay";

/** The choices that make a transition created by the user. */
export interface TransitionRecipe {
	/** Of the transition it was copied from, which may no longer exist. */
	id: string;
	name: string;
	move: RecipeMove;
	direction: RecipeDirection;
	/** How far the pictures move, from 0 to 1 like all the other amounts. */
	strength: number;
	swap: RecipeSwap;
	softness: number;
	isReversed: boolean;
	/** A small black and white picture, as a data address. */
	picture?: string;
	blur: number;
	flash: number;
	flashColor: string;
	glitch: number;
	split: number;
	rhythm: RecipeRhythm;
	overlay?: RecipeOverlay;
}

export const RECIPE_MOVES = [
	{ value: "none", name: "Parado" },
	{ value: "slide", name: "Deslizar" },
	{ value: "zoom-in", name: "Aproximar" },
	{ value: "zoom-out", name: "Afastar" },
	{ value: "spin", name: "Girar" },
	{ value: "shake", name: "Tremer" },
] as const;

export const RECIPE_DIRECTIONS = [
	{ value: "left", name: "Para a esquerda" },
	{ value: "right", name: "Para a direita" },
	{ value: "up", name: "Para cima" },
	{ value: "down", name: "Para baixo" },
] as const;

export const RECIPE_SWAPS = [
	{ value: "dissolve", name: "Dissolver" },
	{ value: "wipe", name: "Cortina" },
	{ value: "circle", name: "Círculo" },
	{ value: "picture", name: "Foto em preto e branco" },
	{ value: "cut", name: "Corte seco" },
] as const;

export const RECIPE_RHYTHMS = [
	{ value: "smooth", name: "Suave" },
	{ value: "even", name: "Constante" },
	{ value: "fast-start", name: "Rápido no começo" },
	{ value: "fast-end", name: "Rápido no fim" },
	{ value: "bounce", name: "Quique" },
] as const;

export type RecipeMove = (typeof RECIPE_MOVES)[number]["value"];
export type RecipeDirection = (typeof RECIPE_DIRECTIONS)[number]["value"];
export type RecipeSwap = (typeof RECIPE_SWAPS)[number]["value"];
export type RecipeRhythm = (typeof RECIPE_RHYTHMS)[number]["value"];

export const MAX_RECIPE_NAME_LENGTH = 40;
const MAX_PICTURE_LENGTH = 400_000;
const PICTURE_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;

type RecipeValues = Omit<TransitionRecipe, "id" | "name">;

const BLANK: RecipeValues = {
	move: "none",
	direction: "left",
	strength: 0.5,
	swap: "dissolve",
	softness: 0.1,
	isReversed: false,
	blur: 0,
	flash: 0,
	flashColor: "#ffffff",
	glitch: 0,
	split: 0,
	rhythm: "smooth",
};

/** Where a new transition can start from. */
export const RECIPE_MODELS: ReadonlyArray<{
	name: string;
	values: RecipeValues;
}> = [
	{ name: "Do zero", values: BLANK },
	{
		name: "Empurrão",
		values: {
			...BLANK,
			move: "slide",
			strength: 1,
			swap: "wipe",
			softness: 0,
			blur: 0.3,
		},
	},
	{
		name: "Clarão",
		values: { ...BLANK, move: "zoom-in", strength: 0.3, flash: 1, blur: 0.3 },
	},
	{
		name: "Falha",
		values: {
			...BLANK,
			move: "shake",
			strength: 0.4,
			glitch: 0.7,
			split: 0.6,
			rhythm: "even",
		},
	},
	{
		name: "Giro",
		values: { ...BLANK, move: "spin", strength: 0.5, blur: 0.5 },
	},
	{
		name: "Círculo que quica",
		values: { ...BLANK, swap: "circle", softness: 0, rhythm: "bounce" },
	},
];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function readAmount({ value, fallback }: { value: unknown; fallback: number }) {
	return typeof value === "number" && Number.isFinite(value)
		? Math.min(1, Math.max(0, value))
		: fallback;
}

function readChoice<T extends string>({
	value,
	options,
	fallback,
}: {
	value: unknown;
	options: ReadonlyArray<{ value: T }>;
	fallback: T;
}): T {
	return options.find((option) => option.value === value)?.value ?? fallback;
}

export function isRecipePicture(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= MAX_PICTURE_LENGTH &&
		PICTURE_PATTERN.test(value)
	);
}

const known = new WeakMap<object, TransitionRecipe | null>();

/**
 * Recipes come from projects and from the Drive, so nothing in them is taken
 * for granted. Returns null for what is not a recipe at all.
 */
export function readRecipe(value: unknown): TransitionRecipe | null {
	if (!isRecord(value)) return null;
	const existing = known.get(value);
	if (existing !== undefined) return existing;
	const recipe = buildRecipe(value);
	known.set(value, recipe);
	return recipe;
}

function buildRecipe(value: Record<string, unknown>): TransitionRecipe | null {
	const { id, name, flashColor, picture } = value;
	const overlay = readOverlay(value.overlay);
	if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id)) return null;
	if (typeof name !== "string" || name.trim() === "") return null;
	return {
		id,
		name: name.trim().slice(0, MAX_RECIPE_NAME_LENGTH),
		move: readChoice({
			value: value.move,
			options: RECIPE_MOVES,
			fallback: BLANK.move,
		}),
		direction: readChoice({
			value: value.direction,
			options: RECIPE_DIRECTIONS,
			fallback: BLANK.direction,
		}),
		strength: readAmount({ value: value.strength, fallback: BLANK.strength }),
		swap: readChoice({
			value: value.swap,
			options: RECIPE_SWAPS,
			fallback: BLANK.swap,
		}),
		softness: readAmount({ value: value.softness, fallback: BLANK.softness }),
		isReversed: value.isReversed === true,
		...(isRecipePicture(picture) && { picture }),
		blur: readAmount({ value: value.blur, fallback: 0 }),
		flash: readAmount({ value: value.flash, fallback: 0 }),
		flashColor:
			typeof flashColor === "string" && /^#[0-9a-f]{6}$/i.test(flashColor)
				? flashColor
				: BLANK.flashColor,
		glitch: readAmount({ value: value.glitch, fallback: 0 }),
		split: readAmount({ value: value.split, fallback: 0 }),
		rhythm: readChoice({
			value: value.rhythm,
			options: RECIPE_RHYTHMS,
			fallback: BLANK.rhythm,
		}),
		...(overlay && { overlay }),
	};
}

function bounce(value: number): number {
	const part = 2.75;
	const height = 7.5625;
	if (value < 1 / part) return height * value ** 2;
	if (value < 2 / part) return height * (value - 1.5 / part) ** 2 + 0.75;
	if (value < 2.5 / part) return height * (value - 2.25 / part) ** 2 + 0.9375;
	return height * (value - 2.625 / part) ** 2 + 0.984375;
}

/**
 * How much of the change is done, and how strong the effects in the middle
 * are. Both go from 0 to 1, and the effects are gone at both ends.
 */
export function getRecipeMoment({
	rhythm,
	progress,
	swapAt = 0.5,
}: {
	rhythm: RecipeRhythm;
	progress: number;
	/** When half of the time of the change has passed. */
	swapAt?: number;
}): { time: number; done: number; middle: number } {
	const given = Math.min(1, Math.max(0, progress));
	const time =
		given < swapAt
			? given / swapAt / 2
			: 0.5 + (given - swapAt) / (1 - swapAt) / 2;
	const bell = (value: number) => 4 * value * (1 - value);
	// Following the bounces, the effects would flicker
	if (rhythm === "bounce") {
		return { time, done: bounce(time), middle: bell(time) };
	}
	const done = {
		even: time,
		smooth: time * time * (3 - 2 * time),
		"fast-start": 1 - (1 - time) ** 3,
		"fast-end": time ** 3,
	}[rhythm];
	return { time, done, middle: bell(done) };
}
