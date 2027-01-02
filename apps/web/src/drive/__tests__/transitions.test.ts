import { describe, expect, test } from "bun:test";
import { RECIPE_MODELS } from "@/transitions/custom/recipe";
import {
	buildTransitionFile,
	buildTransitionRows,
	parseTransitionFile,
} from "../transitions";

const recipe = (id: string) => ({ ...RECIPE_MODELS[0].values, id, name: id });
const here = (id: string, updatedAt: number) => ({
	id,
	updatedAt,
	recipe: recipe(id),
});
const there = (id: string, updatedAt: number) => ({
	id,
	name: id,
	updatedAt,
	file: { id: `f-${id}`, name: `${id}.json` },
});

test("a transition comes back from its file as it was", () => {
	const text = JSON.stringify(buildTransitionFile({ recipe: recipe("a") }));
	expect(parseTransitionFile({ text })).toEqual(recipe("a"));
});

test("says what is wrong with a file", () => {
	const parse = (data: unknown) => () =>
		parseTransitionFile({ text: JSON.stringify(data) });
	expect(() => parseTransitionFile({ text: "{" })).toThrow("broken");
	expect(parse(null)).toThrow("broken");
	expect(parse({ format: 1, recipe: {} })).toThrow("broken");
	expect(parse({ format: 2, recipe: recipe("a") })).toThrow("newer");
});

describe("buildTransitionRows", () => {
	test("shows each one once and which copy is newer", () => {
		const rows = buildTransitionRows({
			local: [here("a", 1), here("b", 5), here("c", 5), here("d", 5)],
			onDrive: [there("b", 5), there("c", 4), there("d", 6), there("e", 1)],
		});
		expect(rows.map(({ id, state }) => `${id} ${state}`)).toEqual([
			"a only-here",
			"b same",
			"c newer-here",
			"d newer-there",
			"e only-there",
		]);
	});
});
