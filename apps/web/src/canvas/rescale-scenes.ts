import type { ChannelData, ElementAnimations } from "@/animation/types";
import type { TCanvasSize } from "@/project/types";
import type { TimelineElement, TimelineTrack, TScene } from "@/timeline/types";

const POSITION_X = "transform.positionX";
const POSITION_Y = "transform.positionY";

function rescaleChannel({
	channel,
	scale,
}: {
	channel: ChannelData;
	scale: number;
}): ChannelData {
	if (!("keys" in channel) || !Array.isArray(channel.keys)) return channel;
	const scaleHandle = <T extends { dv: number }>(handle: T | undefined) =>
		handle && { ...handle, dv: handle.dv * scale };
	return {
		...channel,
		keys: channel.keys.map((key) =>
			typeof key.value === "number"
				? {
						...key,
						value: key.value * scale,
						...("leftHandle" in key && {
							leftHandle: scaleHandle(key.leftHandle),
						}),
						...("rightHandle" in key && {
							rightHandle: scaleHandle(key.rightHandle),
						}),
					}
				: key,
		),
	} as ChannelData;
}

function rescaleElement<TElement extends TimelineElement>({
	element,
	scaleX,
	scaleY,
}: {
	element: TElement;
	scaleX: number;
	scaleY: number;
}): TElement {
	const params = { ...element.params } as Record<string, unknown>;
	const animations: ElementAnimations | undefined = element.animations && {
		...element.animations,
	};
	for (const [key, scale] of [
		[POSITION_X, scaleX],
		[POSITION_Y, scaleY],
	] as const) {
		const value = params[key];
		if (typeof value === "number") params[key] = value * scale;
		const channel = animations?.[key];
		if (animations && channel) {
			animations[key] = rescaleChannel({ channel, scale });
		}
	}
	return {
		...element,
		params,
		...(animations && { animations }),
	} as TElement;
}

/**
 * Positions are pixels from the canvas center. When the canvas changes size
 * they must follow, or everything that was moved ends up outside of it.
 */
export function rescaleScenes({
	scenes,
	from,
	to,
}: {
	scenes: TScene[];
	from: TCanvasSize;
	to: TCanvasSize;
}): TScene[] {
	const scaleX = to.width / from.width;
	const scaleY = to.height / from.height;
	const rescaleTrack = <TTrack extends TimelineTrack>(track: TTrack): TTrack =>
		({
			...track,
			elements: (track.elements as TimelineElement[]).map((element) =>
				rescaleElement({ element, scaleX, scaleY }),
			),
		}) as TTrack;

	return scenes.map((scene) => ({
		...scene,
		tracks: {
			overlay: scene.tracks.overlay.map(rescaleTrack),
			main: rescaleTrack(scene.tracks.main),
			audio: scene.tracks.audio,
		},
	}));
}
