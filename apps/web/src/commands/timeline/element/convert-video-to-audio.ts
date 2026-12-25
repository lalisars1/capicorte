import {
	Command,
	type CommandResult,
	createElementSelectionResult,
} from "@/commands/base-command";
import { EditorCore } from "@/core";
import {
	buildSeparatedAudioElement,
	canExtractSourceAudio,
} from "@/timeline/audio-separation";
import { applyPlacement, resolveTrackPlacement } from "@/timeline/placement";
import {
	findTrackInSceneTracks,
	updateTrackInSceneTracks,
} from "@/timeline/track-element-update";
import type { ElementRef, SceneTracks } from "@/timeline/types";
import { generateUUID } from "@/utils/id";

/** Swaps a video clip for its sound, at the same time and with the same cuts. */
export class ConvertVideoToAudioCommand extends Command {
	private savedState: SceneTracks | null = null;
	private readonly audioId = generateUUID();

	constructor(private readonly clip: ElementRef) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const { tracks } = editor.scenes.getActiveScene();
		const { trackId, elementId } = this.clip;
		const video = findTrackInSceneTracks({ tracks, trackId })?.elements.find(
			(element) => element.id === elementId,
		);
		if (video?.type !== "video" || video.duration <= 0) return;
		const asset = editor.media
			.getAssets()
			.find(({ id }) => id === video.mediaId);
		if (!canExtractSourceAudio(video, asset)) return;

		const audio = {
			...buildSeparatedAudioElement({ sourceElement: video }),
			id: this.audioId,
		};
		const placementResult = resolveTrackPlacement({
			tracks,
			trackType: "audio",
			timeSpans: [{ startTime: audio.startTime, duration: audio.duration }],
			strategy: { type: "firstAvailable" },
		});
		const placed =
			placementResult &&
			applyPlacement({ tracks, placementResult, elements: [audio] });
		if (!placed) return;

		this.savedState = tracks;
		editor.timeline.updateTracks(
			updateTrackInSceneTracks({
				tracks: placed.updatedTracks,
				trackId,
				update: (track) => ({
					...track,
					elements: track.elements.filter(({ id }) => id !== elementId),
				}),
			}),
		);
		return createElementSelectionResult([
			{ trackId: placed.targetTrackId, elementId: this.audioId },
		]);
	}

	undo(): void {
		if (!this.savedState) return;
		EditorCore.getInstance().timeline.updateTracks(this.savedState);
	}
}
