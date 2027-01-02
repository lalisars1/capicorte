import type { MediaAsset } from "@/media/types";
import { clampRetimeRate } from "@/retime/rate";
import type {
	SceneTracks,
	TimelineElement,
	UploadAudioElement,
} from "@/timeline";
import { findTransitions } from "@/transitions";
import { mediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import { getTransitionAssetId } from "./files";

function buildSounds({
	elements,
	assetIds,
}: {
	elements: readonly TimelineElement[];
	assetIds: ReadonlySet<string>;
}): UploadAudioElement[] {
	return findTransitions({ elements }).flatMap(
		({ recipe, incoming, startTime, duration }) => {
			const overlay = recipe?.overlay;
			if (!overlay?.hasSound || !overlay.isSoundOn || overlay.volume === 0) {
				return [];
			}
			const mediaId = getTransitionAssetId(overlay);
			if (!assetIds.has(mediaId)) return [];
			const rate = (overlay.duration * TICKS_PER_SECOND) / duration;
			return {
				id: `${incoming.id}-transition`,
				type: "audio",
				sourceType: "upload",
				name: overlay.name,
				mediaId,
				startTime: mediaTime({ ticks: Math.round(startTime) }),
				duration: mediaTime({ ticks: Math.round(duration) }),
				trimStart: ZERO_MEDIA_TIME,
				trimEnd: ZERO_MEDIA_TIME,
				params: { volume: 20 * Math.log10(overlay.volume) },
				// The video fits the transition, and its sound goes along
				retime: { rate: clampRetimeRate({ rate }), maintainPitch: true },
			};
		},
	);
}

/** The tracks with one more, for the sounds of the transitions. */
export function withTransitionSounds({
	tracks,
	mediaAssets,
}: {
	tracks: SceneTracks;
	mediaAssets: readonly MediaAsset[];
}): SceneTracks {
	const assetIds = new Set(mediaAssets.map(({ id }) => id));
	const elements = [tracks.main, ...tracks.overlay].flatMap((track) =>
		track.type === "video" && !track.muted && !track.hidden
			? buildSounds({ elements: track.elements, assetIds })
			: [],
	);
	if (elements.length === 0) return tracks;
	return {
		...tracks,
		audio: [
			...tracks.audio,
			{
				id: "transition-sounds",
				name: "",
				type: "audio",
				muted: false,
				elements,
			},
		],
	};
}
