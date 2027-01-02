import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import { getElementLocalTime } from "@/animation";
import type { MediaAsset } from "@/media/types";
import { buildTransformFromParams } from "@/rendering";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { getClipTimeAtSourceTime, getSourceTimeAtClipTime } from "@/retime";
import type { SceneTracks, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import type { MotionPoint } from "./motion";
import {
	ObjectTracker,
	type PictureSampler,
	type TrackedBox,
} from "./object-tracker";

export interface CanvasRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface Size {
	width: number;
	height: number;
}

export type FollowStop =
	/** Followed until the end of the clip */
	| "end"
	/** The video ends, or another one starts, before the clip does */
	| "video-end"
	| "lost";

export type FollowResult =
	| { status: "done"; points: MotionPoint[]; stop: FollowStop }
	| { status: "no-video" | "too-small" | "plain" | "cancelled" };

/** The object is read at about this size, which is plenty to recognize it. */
const OBJECT_PICTURE_SIZE = 90;
const MIN_OBJECT_SIZE = 8;
const PAUSE_EVERY_MS = 24;

/** Turns pixels of the video into pixels of the project and back. */
function getPlacement({
	clip,
	video,
	canvas,
	time,
}: {
	clip: VideoElement;
	video: Size;
	canvas: Size;
	time: number;
}) {
	const transform = resolveTransformAtTime({
		baseTransform: buildTransformFromParams({ params: clip.params }),
		animations: clip.animations,
		localTime: getElementLocalTime({
			timelineTime: time,
			elementStartTime: clip.startTime,
			elementDuration: clip.duration,
		}),
	});
	const contain = Math.min(
		canvas.width / video.width,
		canvas.height / video.height,
	);
	const scaleX = contain * transform.scaleX || 1e-6;
	const scaleY = contain * transform.scaleY || 1e-6;
	const angle = (transform.rotate * Math.PI) / 180;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	return {
		scale: Math.sqrt(Math.abs(scaleX * scaleY)),
		scaleX: Math.abs(scaleX),
		scaleY: Math.abs(scaleY),
		/** Measured from the middle of the project's picture */
		toCanvas: ({ x, y }: { x: number; y: number }) => {
			const u = (x - video.width / 2) * scaleX;
			const v = (y - video.height / 2) * scaleY;
			return {
				x: transform.position.x + u * cos - v * sin,
				y: transform.position.y + u * sin + v * cos,
			};
		},
		toVideo: ({ x, y }: { x: number; y: number }) => {
			const u = x - transform.position.x;
			const v = y - transform.position.y;
			return {
				x: (u * cos + v * sin) / scaleX + video.width / 2,
				y: (-u * sin + v * cos) / scaleY + video.height / 2,
			};
		},
	};
}

function getVideoSize({ asset }: { asset: MediaAsset }): Size | null {
	return asset.width && asset.height
		? { width: asset.width, height: asset.height }
		: null;
}

/** The video on top at that spot of the picture. */
function findVideo({
	tracks,
	assets,
	canvas,
	time,
	at,
}: {
	tracks: SceneTracks;
	assets: MediaAsset[];
	canvas: Size;
	time: number;
	at: { x: number; y: number };
}) {
	for (const track of [...tracks.overlay, tracks.main]) {
		if ("hidden" in track && track.hidden) continue;
		for (const clip of track.elements) {
			if (clip.type !== "video" || clip.hidden) continue;
			if (time < clip.startTime || time >= clip.startTime + clip.duration) {
				continue;
			}
			const asset = assets.find(({ id }) => id === clip.mediaId);
			const video = asset && getVideoSize({ asset });
			if (!asset || !video) continue;
			const spot = getPlacement({ clip, video, canvas, time }).toVideo(at);
			if (
				spot.x >= 0 &&
				spot.y >= 0 &&
				spot.x <= video.width &&
				spot.y <= video.height
			) {
				const clips = track.elements.filter(
					(element): element is VideoElement => element.type === "video",
				);
				return { clip, clips, asset, video };
			}
		}
	}
	return null;
}

/** A cut in the middle of a video does not end it. */
function findContinuation({
	clip,
	clips,
}: {
	clip: VideoElement;
	clips: VideoElement[];
}): VideoElement | null {
	const end = clip.startTime + clip.duration;
	return (
		clips.find(
			(other) =>
				!other.hidden &&
				other.mediaId === clip.mediaId &&
				Math.abs(other.startTime - end) <= 1,
		) ?? null
	);
}

function createSampler(): {
	sample: PictureSampler;
	show: (picture: { canvas: CanvasImageSource; scale: number }) => void;
} {
	const canvas = new OffscreenCanvas(1, 1);
	const context = canvas.getContext("2d", {
		alpha: false,
		willReadFrequently: false,
	});
	if (!context) throw new Error("Não foi possível ler a imagem do vídeo");
	let picture: { canvas: CanvasImageSource; scale: number } | null = null;
	return {
		show: (next) => {
			picture = next;
		},
		sample: ({ x, y, width, height, pixelSize }) => {
			if (canvas.width !== width || canvas.height !== height) {
				canvas.width = width;
				canvas.height = height;
			}
			context.setTransform(1, 0, 0, 1, 0, 0);
			context.fillRect(0, 0, width, height);
			if (picture) {
				const scale = picture.scale / pixelSize;
				context.imageSmoothingQuality = "medium";
				context.setTransform(
					scale,
					0,
					0,
					scale,
					width / 2 - x / pixelSize,
					height / 2 - y / pixelSize,
				);
				context.drawImage(picture.canvas, 0, 0);
			}
			return context.getImageData(0, 0, width, height).data;
		},
	};
}

/**
 * Follows what is inside `area` from `startTime` on, for as long as the clip
 * from `clipStart` to `clipEnd` is on the timeline.
 */
export async function followObject({
	tracks,
	assets,
	canvas,
	area,
	startTime,
	clipStart,
	clipEnd,
	signal,
	onProgress,
}: {
	tracks: SceneTracks;
	assets: MediaAsset[];
	canvas: Size;
	area: CanvasRect;
	startTime: number;
	clipStart: number;
	clipEnd: number;
	signal: AbortSignal;
	onProgress: (progress: number) => void;
}): Promise<FollowResult> {
	const middle = {
		x: area.x + area.width / 2 - canvas.width / 2,
		y: area.y + area.height / 2 - canvas.height / 2,
	};
	const source = findVideo({
		tracks,
		assets,
		canvas,
		time: startTime,
		at: middle,
	});
	if (!source) return { status: "no-video" };

	const { clips, asset, video } = source;
	const firstPlacement = getPlacement({
		clip: source.clip,
		video,
		canvas,
		time: startTime,
	});
	const firstBox: TrackedBox = {
		...firstPlacement.toVideo(middle),
		width: area.width / firstPlacement.scaleX,
		height: area.height / firstPlacement.scaleY,
	};
	if (Math.min(firstBox.width, firstBox.height) < MIN_OBJECT_SIZE) {
		return { status: "too-small" };
	}

	const input = new Input({
		source: new BlobSource(asset.file),
		formats: ALL_FORMATS,
	});
	try {
		const videoTrack = await input.getPrimaryVideoTrack();
		if (!videoTrack || !(await videoTrack.canDecode())) {
			throw new Error("Formato de vídeo não aceito");
		}
		const reduction = Math.min(
			1,
			OBJECT_PICTURE_SIZE / Math.max(firstBox.width, firstBox.height),
		);
		const sink = new CanvasSink(videoTrack, {
			width: Math.max(2, Math.round((video.width * reduction) / 2) * 2),
			poolSize: 2,
		});
		const { sample, show } = createSampler();

		const points: MotionPoint[] = [];
		let tracker: ObjectTracker | null = null;
		let clip: VideoElement | null = source.clip;
		let from = startTime;
		let lastPause = performance.now();

		while (clip) {
			const current: VideoElement = clip;
			const until = Math.min(current.startTime + current.duration, clipEnd);
			const toSeconds = (time: number) =>
				(current.trimStart +
					getSourceTimeAtClipTime({
						clipTime: time - current.startTime,
						retime: current.retime,
					})) /
				TICKS_PER_SECOND;

			for await (const picture of sink.canvases(
				toSeconds(from),
				toSeconds(until),
			)) {
				if (signal.aborted) return { status: "cancelled" };
				const time = Math.max(
					from,
					current.startTime +
						getClipTimeAtSourceTime({
							sourceTime:
								picture.timestamp * TICKS_PER_SECOND - current.trimStart,
							retime: current.retime,
						}),
				);
				if (time >= until) break;
				show({
					canvas: picture.canvas,
					scale: video.width / picture.canvas.width,
				});

				let box: TrackedBox | null = null;
				const seconds = time / TICKS_PER_SECOND;
				if (!tracker) {
					tracker = ObjectTracker.start({
						box: firstBox,
						time: seconds,
						sample,
					});
					if (!tracker) return { status: "plain" };
					box = firstBox;
				} else {
					const result = tracker.next({
						time: seconds,
						frameWidth: video.width,
						frameHeight: video.height,
						sample,
					});
					if (result.status === "lost") {
						return { status: "done", points, stop: "lost" };
					}
					if (result.status === "found") box = result.box;
				}

				if (box) {
					const placement = getPlacement({
						clip: current,
						video,
						canvas,
						time,
					});
					points.push({
						time: time - clipStart,
						...placement.toCanvas(box),
						size:
							(box.width / firstBox.width) *
							(placement.scale / firstPlacement.scale),
					});
				}

				if (performance.now() - lastPause > PAUSE_EVERY_MS) {
					onProgress((time - startTime) / (clipEnd - startTime));
					// Lets the app draw and react in between
					await new Promise((resolve) => setTimeout(resolve, 0));
					lastPause = performance.now();
				}
			}

			if (until >= clipEnd) break;
			from = until;
			clip = findContinuation({ clip: current, clips });
		}

		if (points.length === 0) return { status: "no-video" };
		const lastSeen = points[points.length - 1].time + clipStart;
		const wasHiddenAtEnd = from - lastSeen > TICKS_PER_SECOND / 2;
		return {
			status: "done",
			points,
			stop: clip ? "end" : wasHiddenAtEnd ? "lost" : "video-end",
		};
	} finally {
		input.dispose();
	}
}
