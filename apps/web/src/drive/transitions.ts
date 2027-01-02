import { readRecipe, type TransitionRecipe } from "@/transitions/custom/recipe";
import type { MyTransition } from "@/transitions/custom/store";
import type { DriveFile } from "./api";

const FORMAT = 1;

export interface DriveTransition {
	id: string;
	name: string;
	updatedAt: number;
	/** The file that it needs, if there is one. */
	overlayId?: string;
	file: DriveFile;
}

/** What is in the file of each transition on the Drive. */
export function buildTransitionFile({ recipe }: { recipe: TransitionRecipe }) {
	return { format: FORMAT, recipe };
}

/** Throws "broken" or "newer" for what this version cannot open. */
export function parseTransitionFile({
	text,
}: {
	text: string;
}): TransitionRecipe {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error("broken");
	}
	if (typeof data !== "object" || data === null || !("format" in data)) {
		throw new Error("broken");
	}
	if (typeof data.format === "number" && data.format > FORMAT) {
		throw new Error("newer");
	}
	const recipe = readRecipe("recipe" in data ? data.recipe : null);
	if (!recipe) throw new Error("broken");
	return recipe;
}

export interface TransitionRow {
	id: string;
	name: string;
	here: MyTransition | null;
	onDrive: DriveTransition | null;
	state: "only-here" | "only-there" | "same" | "newer-here" | "newer-there";
}

/** Each transition once, by name. */
export function buildTransitionRows({
	local,
	onDrive,
}: {
	local: readonly MyTransition[];
	onDrive: readonly DriveTransition[];
}): TransitionRow[] {
	const rows = local.map((here): TransitionRow => {
		const there = onDrive.find(({ id }) => id === here.id) ?? null;
		const change = there ? here.updatedAt - there.updatedAt : 0;
		return {
			id: here.id,
			name: here.recipe.name,
			here,
			onDrive: there,
			state: !there
				? "only-here"
				: change === 0
					? "same"
					: change > 0
						? "newer-here"
						: "newer-there",
		};
	});
	const others = onDrive
		.filter(({ id }) => !local.some((here) => here.id === id))
		.map(
			(there): TransitionRow => ({
				id: there.id,
				name: there.name,
				here: null,
				onDrive: there,
				state: "only-there",
			}),
		);
	return [...rows, ...others].sort((a, b) =>
		a.name.localeCompare(b.name, "pt-BR"),
	);
}
