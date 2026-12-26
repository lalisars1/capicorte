import type { EditorCore } from "@/core";
import {
	buildTransition,
	findCuts,
	type ClipCut,
	type TransitionType,
} from "@/transitions";

export interface TrackCut {
	trackId: string;
	cut: ClipCut;
}

export function applyTransition({
	editor,
	targets,
	type,
}: {
	editor: EditorCore;
	targets: TrackCut[];
	type: TransitionType;
}): void {
	editor.timeline.updateElements({
		updates: targets.map(({ trackId, cut }) => ({
			trackId,
			elementId: cut.incoming.id,
			patch: { transitionIn: buildTransition({ cut, type }) },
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
