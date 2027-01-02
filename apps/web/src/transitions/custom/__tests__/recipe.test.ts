import { describe, expect, test } from "bun:test";
import {
	getRecipeMoment,
	RECIPE_MODELS,
	RECIPE_RHYTHMS,
	readRecipe,
	type TransitionRecipe,
} from "../recipe";
import { getRecipeUniforms, RECIPE_UNIFORMS } from "../shader";

const recipe: TransitionRecipe = {
	...RECIPE_MODELS[1].values,
	id: "abc-1",
	name: "Minha",
};

describe("readRecipe", () => {
	test("keeps every model as it is", () => {
		for (const { values } of RECIPE_MODELS) {
			const full = { ...values, id: "a", name: "b" };
			expect(readRecipe({ ...full })).toEqual(full);
		}
	});

	test("refuses what is not a recipe", () => {
		for (const value of [null, 1, "x", {}, { id: "a" }, { name: "b" }]) {
			expect(readRecipe(value)).toBeNull();
		}
		expect(readRecipe({ ...recipe, id: "../x" })).toBeNull();
		expect(readRecipe({ ...recipe, name: "  " })).toBeNull();
	});

	test("replaces values that make no sense", () => {
		const read = readRecipe({
			...recipe,
			name: "n".repeat(200),
			move: "fly",
			swap: 3,
			strength: 99,
			blur: Number.NaN,
			flash: "1",
			flashColor: "red; }",
			picture: "https://example.com/a.png",
			other: "value",
		});
		expect(read).toMatchObject({
			move: "none",
			swap: "dissolve",
			strength: 1,
			blur: 0,
			flash: 0,
			flashColor: "#ffffff",
		});
		expect(read?.name.length).toBe(40);
		expect(read && "picture" in read).toBe(false);
		expect(read && "other" in read).toBe(false);
	});

	test("only takes small pictures that are inside it", () => {
		const picture = "data:image/jpeg;base64,AAAA";
		expect(readRecipe({ ...recipe, picture })?.picture).toBe(picture);
		for (const wrong of [
			"data:image/svg+xml;base64,AAAA",
			`data:image/png;base64,${"A".repeat(400_000)}`,
		]) {
			expect(readRecipe({ ...recipe, picture: wrong })?.picture).toBeUndefined();
		}
	});
});

describe("getRecipeMoment", () => {
	test("starts at one clip and ends at the other, without effects", () => {
		for (const { value: rhythm } of RECIPE_RHYTHMS) {
			const start = getRecipeMoment({ rhythm, progress: 0 });
			const end = getRecipeMoment({ rhythm, progress: 1 });
			expect(start.done).toBeCloseTo(0);
			expect(start.middle).toBeCloseTo(0);
			expect(end.done).toBeCloseTo(1);
			expect(end.middle).toBeCloseTo(0);
			for (let step = 0; step <= 50; step++) {
				const { done, middle } = getRecipeMoment({
					rhythm,
					progress: step / 50,
				});
				expect(done >= 0 && done <= 1.000001).toBe(true);
				expect(middle >= 0 && middle <= 1).toBe(true);
			}
		}
	});
});

describe("getRecipeUniforms", () => {
	test("gives the shader every value", () => {
		const { values } = getRecipeUniforms({
			recipe: { ...recipe, flashColor: "#ff0080" },
			progress: 0.5,
			hasPicture: false,
		});
		for (const name of RECIPE_UNIFORMS) {
			expect(values[name].every(Number.isFinite)).toBe(true);
		}
		expect(values.flashColor[0]).toBe(1);
		expect(values.flashColor[2]).toBeCloseTo(0.5, 1);
	});

	test("dissolves while the picture is missing", () => {
		const own = { ...recipe, swap: "picture" as const };
		const kind = (hasPicture: boolean) =>
			getRecipeUniforms({ recipe: own, progress: 0.5, hasPicture }).values
				.swapKind[0];
		expect(kind(false)).toBe(0);
		expect(kind(true)).toBe(3);
	});
});
