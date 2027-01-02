import { toast } from "sonner";
import type { EditorCore } from "@/core";
import {
	buildTransition,
	findCuts,
	type ClipCut,
	type TransitionChoice,
} from "@/transitions";
import { addOverlayToProject } from "@/transitions/custom/files";
import type { TransitionRecipe } from "@/transitions/custom/recipe";

export interface TrackCut {
	trackId: string;
	cut: ClipCut;
}

/** What goes in front shows as soon as its file is in the project. */
export function bringOverlay({
	editor,
	recipe,
}: {
	editor: EditorCore;
	recipe: TransitionRecipe | undefined;
}): void {
	void addOverlayToProject({ editor, recipe }).catch((error) => {
		console.error("Could not add the file of a transition:", error);
		toast.error("Não foi possível pôr o arquivo da transição no projeto");
	});
}

export function applyTransition({
	editor,
	targets,
	type,
	recipe,
}: TransitionChoice & {
	editor: EditorCore;
	targets: TrackCut[];
}): void {
	bringOverlay({ editor, recipe });
	editor.timeline.updateElements({
		updates: targets.map(({ trackId, cut }) => ({
			trackId,
			elementId: cut.incoming.id,
			patch: { transitionIn: buildTransition({ cut, type, recipe }) },
		})),
	});
}

/**
 * Where the + button puts a transition: between the selected clips, next to
 * the only selected one, or at the cut closest to the playhead.
 */
export function findTargetCuts({ editor }: { editor: EditorCore }): TrackCut[] {
	const { overlay, main } = editor.scenes.getActiveScene().tracks;
	const cuts = [main, ...overlay].flatMap((track) =>
		track.type === "video"
			? findCuts({ elements: track.elements }).map((cut) => ({
					trackId: track.id,
					cut,
				}))
			: [],
	);
	const selected = new Set(
		editor.selection.getSelectedElements().map(({ elementId }) => elementId),
	);
	const isIncoming = ({ cut }: TrackCut) => selected.has(cut.incoming.id);
	const isOutgoing = ({ cut }: TrackCut) => selected.has(cut.outgoing.id);

	const between = cuts.filter((item) => isIncoming(item) && isOutgoing(item));
	if (between.length > 0) return between;
	const beside = cuts.find(isIncoming) ?? cuts.find(isOutgoing);
	if (beside) return [beside];

	const now = editor.playback.getCurrentTime();
	const distance = ({ cut }: TrackCut) => Math.abs(cut.time - now);
	return cuts.sort((a, b) => distance(a) - distance(b)).slice(0, 1);
}

export const NO_CUT_MESSAGE =
	"A transição fica entre dois clipes encostados na mesma faixa. Encoste dois clipes e tente de novo.";
