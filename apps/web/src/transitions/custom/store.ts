import { create } from "zustand";
import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { removeUnusedLibraryFiles } from "./files";
import {
	MAX_RECIPE_NAME_LENGTH,
	readRecipe,
	type TransitionRecipe,
} from "./recipe";

/** A transition of the user, kept on this computer and not in a project. */
export interface MyTransition {
	id: string;
	updatedAt: number;
	recipe: TransitionRecipe;
}

interface MyTransitionsState {
	/** Newest last. */
	items: MyTransition[];
	/** What the editor of transitions is showing, or null while closed. */
	draft: TransitionDraft | null;
}

interface TransitionDraft {
	/** Null for a new one. */
	recipe: TransitionRecipe | null;
	onSaved?: (recipe: TransitionRecipe) => void;
}

export const useMyTransitionsStore = create<MyTransitionsState>()(() => ({
	items: [],
	draft: null,
}));

const adapter = new IndexedDBAdapter<MyTransition>({
	dbName: "capicorte-transitions",
	storeName: "transitions",
});

let loading: Promise<void> | null = null;

async function readAll(): Promise<void> {
	const ids = await adapter.list();
	const saved = await Promise.all(ids.map((id) => adapter.get(id)));
	const items = saved.flatMap((item) => {
		const recipe = readRecipe(item?.recipe);
		return item && recipe
			? { id: recipe.id, updatedAt: Number(item.updatedAt) || 0, recipe }
			: [];
	});
	items.sort((a, b) => a.updatedAt - b.updatedAt);
	useMyTransitionsStore.setState({ items });
	await removeUnusedLibraryFiles({
		recipes: items.map(({ recipe }) => recipe),
	}).catch((error) => console.warn("Could not remove unused files:", error));
}

export function loadMyTransitions(): Promise<void> {
	loading ??= readAll().catch((error) => {
		console.error("Could not read the transitions of the user:", error);
		loading = null;
	});
	return loading;
}

export async function saveMyTransition({
	recipe,
	updatedAt = Date.now(),
}: {
	recipe: TransitionRecipe;
	updatedAt?: number;
}): Promise<void> {
	await loadMyTransitions();
	const item: MyTransition = { id: recipe.id, updatedAt, recipe };
	await adapter.set({ key: item.id, value: item });
	const { items } = useMyTransitionsStore.getState();
	useMyTransitionsStore.setState({
		items: items.some(({ id }) => id === item.id)
			? items.map((other) => (other.id === item.id ? item : other))
			: [...items, item],
	});
}

const COPY_SUFFIX = " (cópia)";

/**
 * A clip keeps the transition as it was when it got there. Saving that one
 * after a change must not replace what the user made of it since.
 */
export function keepNewerTransition({
	recipe,
	original,
	items,
	newId,
}: {
	recipe: TransitionRecipe;
	/** What the change started from, or null for a new one. */
	original: TransitionRecipe | null;
	items: readonly MyTransition[];
	newId: string;
}): TransitionRecipe {
	const mine = items.find(({ id }) => id === recipe.id)?.recipe;
	const toText = (value: TransitionRecipe) => JSON.stringify(readRecipe(value));
	if (!mine || !original || toText(mine) === toText(original)) return recipe;
	const name =
		recipe.name === mine.name
			? recipe.name.slice(0, MAX_RECIPE_NAME_LENGTH - COPY_SUFFIX.length) +
				COPY_SUFFIX
			: recipe.name;
	return { ...recipe, id: newId, name };
}

export async function removeMyTransition({ id }: { id: string }): Promise<void> {
	await adapter.remove(id);
	useMyTransitionsStore.setState(({ items }) => ({
		items: items.filter((item) => item.id !== id),
	}));
}

export function openTransitionEditor(draft: TransitionDraft): void {
	useMyTransitionsStore.setState({ draft });
}
