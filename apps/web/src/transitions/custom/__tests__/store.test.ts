import { describe, expect, test } from "bun:test";
import { RECIPE_MODELS, type TransitionRecipe } from "../recipe";
import { keepNewerTransition } from "../store";

const original: TransitionRecipe = {
	...RECIPE_MODELS[0].values,
	id: "one",
	name: "Giro",
};
const edited = { ...original, blur: 0.4 };
const mine = (recipe: TransitionRecipe) => [
	{ id: recipe.id, updatedAt: 1, recipe },
];
const keep = (args: Partial<Parameters<typeof keepNewerTransition>[0]>) =>
	keepNewerTransition({
		recipe: edited,
		original,
		items: mine({ ...original }),
		newId: "two",
		...args,
	});

describe("saving a transition that a clip has", () => {
	test("replaces the one of the user if it is the same", () => {
		expect(keep({})).toEqual(edited);
	});

	test("does not replace one that changed since", () => {
		const items = mine({ ...original, flash: 1 });
		expect(keep({ items })).toEqual({
			...edited,
			id: "two",
			name: "Giro (cópia)",
		});
	});

	test("keeps a name that the user just gave it", () => {
		const items = mine({ ...original, flash: 1 });
		const recipe = { ...edited, name: "Outro" };
		expect(keep({ items, recipe }).name).toBe("Outro");
	});

	test("cuts a long name to fit", () => {
		const name = "a".repeat(40);
		const items = mine({ ...original, name, flash: 1 });
		expect(keep({ items, recipe: { ...edited, name } }).name).toBe(
			`${"a".repeat(32)} (cópia)`,
		);
	});

	test("goes back to the list if it is not there", () => {
		expect(keep({ items: [] })).toEqual(edited);
	});
});
