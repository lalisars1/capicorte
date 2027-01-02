import {
	getRecipeMoment,
	type RecipeDirection,
	type RecipeMove,
	type TransitionRecipe,
} from "./recipe";

const MOVES: Record<RecipeMove, number> = {
	none: 0,
	slide: 1,
	"zoom-in": 2,
	"zoom-out": 2,
	spin: 3,
	shake: 4,
};

// The pictures are measured from the bottom left corner
const DIRECTIONS: Record<RecipeDirection, [number, number]> = {
	left: [-1, 0],
	right: [1, 0],
	up: [0, 1],
	down: [0, -1],
};

const SWAPS = { dissolve: 0, wipe: 1, circle: 2, picture: 3, cut: 4 } as const;

export const RECIPE_UNIFORMS = [
	"time",
	"middle",
	"moveKind",
	"direction",
	"turn",
	"strength",
	"swapKind",
	"softness",
	"isReversed",
	"blur",
	"flash",
	"flashColor",
	"glitch",
	"split",
] as const;

export type RecipeUniform = (typeof RECIPE_UNIFORMS)[number];

/** What the shader below needs to draw a recipe at one moment. */
export function getRecipeUniforms({
	recipe,
	progress,
	hasPicture,
}: {
	recipe: TransitionRecipe;
	progress: number;
	hasPicture: boolean;
}): { done: number; values: Record<RecipeUniform, number[]> } {
	const { move, direction, swap } = recipe;
	const { time, done, middle } = getRecipeMoment({
		rhythm: recipe.rhythm,
		progress,
		swapAt: recipe.overlay?.swapAt,
	});
	const isForward = direction === "right" || direction === "down";
	const turn =
		move === "zoom-in" || (move === "spin" && !isForward) ? 1 : -1;
	return {
		done,
		values: {
			time: [time],
			middle: [middle],
			moveKind: [MOVES[move]],
			direction: DIRECTIONS[direction],
			turn: [turn],
			strength: [recipe.strength],
			swapKind: [SWAPS[swap === "picture" && !hasPicture ? "dissolve" : swap]],
			softness: [recipe.softness],
			isReversed: [recipe.isReversed ? 1 : 0],
			blur: [recipe.blur],
			flash: [recipe.flash],
			flashColor: [1, 3, 5].map(
				(start) =>
					Number.parseInt(recipe.flashColor.slice(start, start + 2), 16) / 255,
			),
			glitch: [recipe.glitch],
			split: [recipe.split],
		},
	};
}

/** One program draws every recipe, so changing a value compiles nothing. */
export const RECIPE_SHADER = `
uniform sampler2D orderPicture;
uniform float time;
uniform float middle;
uniform float moveKind;
uniform vec2 direction;
uniform float turn;
uniform float strength;
uniform float swapKind;
uniform float softness;
uniform float isReversed;
uniform float blur;
uniform float flash;
uniform vec3 flashColor;
uniform float glitch;
uniform float split;

const float TAPS = 16.0;
const float PI = 3.141592653589793;

float random(vec2 seed) {
	return fract(sin(dot(seed, vec2(12.9898, 78.233))) * 43758.5453);
}

// Past the border a picture goes on mirrored, so no empty space shows
vec2 mirrored(vec2 uv) {
	return 1.0 - abs(mod(uv, 2.0) - 1.0);
}

vec2 rotated(vec2 uv, float angle) {
	vec2 size = vec2(ratio, 1.0);
	vec2 point = (uv - 0.5) * size;
	float c = cos(angle);
	float s = sin(angle);
	return vec2(point.x * c + point.y * s, point.y * c - point.x * s) / size + 0.5;
}

// The picture that leaves goes from 0 to 1, and the other from -1 to 0
vec2 moved(vec2 uv, float position) {
	if (moveKind == 1.0) return uv - direction * position * strength;
	if (moveKind == 2.0) return 0.5 + (uv - 0.5) / pow(1.0 + 3.0 * strength, position * turn);
	if (moveKind == 3.0) return rotated(uv, position * turn * strength * PI);
	if (moveKind == 4.0) return uv + vec2(sin(time * 61.0), cos(time * 47.0)) * strength * middle * 0.08;
	return uv;
}

// The blur follows the movement
vec2 spread(vec2 uv, float tap, float noise) {
	float amount = blur * middle;
	float along = (tap + noise) / TAPS - 0.5;
	if (moveKind == 1.0) return uv + direction * along * amount * 0.35;
	if (moveKind == 2.0) return 0.5 + (uv - 0.5) * (1.0 + along * amount * 0.7);
	if (moveKind == 3.0) return rotated(uv, along * amount * 0.8);
	float angle = (tap + noise) * 2.399963;
	float radius = sqrt((tap + 0.5) / TAPS) * amount * 0.07;
	return uv + vec2(cos(angle) / ratio, sin(angle)) * radius;
}

vec2 broken(vec2 uv) {
	float moment = floor(time * 14.0);
	float row = floor(uv.y * 24.0);
	float block = floor(uv.y * 7.0);
	float push = random(vec2(block, moment)) - 0.5 + (random(vec2(row, moment + 3.0)) - 0.5) * 0.5;
	float isOn = step(0.45, random(vec2(row, moment + 9.0)));
	return uv + vec2(push * isOn * glitch * middle * 0.35, 0.0);
}

vec3 fromAt(vec2 uv, vec2 shift) {
	vec3 color = getFromColor(mirrored(uv)).rgb;
	if (split > 0.0) {
		color.r = getFromColor(mirrored(uv + shift)).r;
		color.b = getFromColor(mirrored(uv - shift)).b;
	}
	return color;
}

vec3 toAt(vec2 uv, vec2 shift) {
	vec3 color = getToColor(mirrored(uv)).rgb;
	if (split > 0.0) {
		color.r = getToColor(mirrored(uv + shift)).r;
		color.b = getToColor(mirrored(uv - shift)).b;
	}
	return color;
}

// How much of the next picture shows here
float getShare(vec2 uv) {
	if (swapKind == 0.0) return progress;
	if (swapKind == 4.0) return step(0.5, time);
	float order;
	if (swapKind == 1.0) {
		order = dot(uv - 0.5, direction) + 0.5;
	} else if (swapKind == 2.0) {
		vec2 size = vec2(ratio, 1.0);
		order = length((uv - 0.5) * size) / length(size * 0.5);
	} else {
		order = texture2D(orderPicture, vec2(uv.x, 1.0 - uv.y)).r;
	}
	if (isReversed == 1.0 && swapKind > 1.0) order = 1.0 - order;
	float edge = max(softness, 0.004);
	return smoothstep(order, order + edge, progress * (1.0 + edge));
}

vec4 transition(vec2 uv) {
	vec2 point = glitch > 0.0 ? broken(uv) : uv;
	float share = getShare(point);
	vec2 shift = (moveKind == 1.0 ? direction : vec2(1.0, 0.0)) * split * middle * 0.05;
	vec3 from = vec3(0.0);
	vec3 to = vec3(0.0);
	if (blur * middle > 0.001) {
		float noise = random(uv);
		for (float tap = 0.0; tap < TAPS; tap++) {
			vec2 place = spread(point, tap, noise);
			if (share < 1.0) from += fromAt(moved(place, progress), shift) / TAPS;
			if (share > 0.0) to += toAt(moved(place, progress - 1.0), shift) / TAPS;
		}
	} else {
		from = fromAt(moved(point, progress), shift);
		to = toAt(moved(point, progress - 1.0), shift);
	}
	vec3 color = mix(from, to, share);
	return vec4(mix(color, flashColor, flash * middle), 1.0);
}`;
