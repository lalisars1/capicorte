import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { findTransitions } from "@/transitions";
import { getTransitionAssetId } from "@/transitions/custom/files";
import type { NodeTransition, VisualNode } from "./nodes/visual-node";
import type { MediaAsset } from "@/media/types";
import { RootNode } from "./nodes/root-node";
import { VideoNode } from "./nodes/video-node";
import { ImageNode } from "./nodes/image-node";
import { TextNode } from "./nodes/text-node";
import { StickerNode } from "./nodes/sticker-node";
import { GraphicNode } from "./nodes/graphic-node";
import { ColorNode } from "./nodes/color-node";
import { BlurBackgroundNode } from "./nodes/blur-background-node";
import { EffectLayerNode } from "./nodes/effect-layer-node";
import type { AnyBaseNode } from "./nodes/base-node";
import type { TBackground, TCanvasSize } from "@/project/types";
import { DEFAULT_BACKGROUND_BLUR_INTENSITY } from "@/background/blur";
import {
	buildTransformFromParams,
	readBlendModeFromParams,
	readOpacityFromParams,
} from "@/rendering";

const PREVIEW_MAX_IMAGE_SIZE = 2048;

function getVisibleSortedElements({ track }: { track: TimelineTrack }) {
	return track.elements
		.filter((element) => !("hidden" in element && element.hidden))
		.slice()
		.sort((a, b) => {
			if (a.startTime !== b.startTime) return a.startTime - b.startTime;
			return a.id.localeCompare(b.id);
		});
}

interface TrackTransitions {
	byElement: Map<string, NodeTransition[]>;
	streams: Map<string, number>;
	/** The two sides only know each other after both nodes exist. */
	link: (args: { nodes: Map<string, VisualNode> }) => void;
}

function getTrackTransitions({
	elements,
	isMainTrack,
	mediaMap,
}: {
	elements: TimelineElement[];
	isMainTrack: boolean;
	mediaMap: Map<string, MediaAsset>;
}): TrackTransitions {
	const byElement = new Map<string, NodeTransition[]>();
	const streams = new Map<string, number>();
	const pairs: Array<{ elementId: string; side: NodeTransition }> = [];

	for (const found of findTransitions({ elements })) {
		const { type, recipe, startTime, duration, outgoing, incoming } = found;
		const overlay = recipe?.overlay;
		const base = {
			type,
			overlayAsset: overlay && mediaMap.get(getTransitionAssetId(overlay)),
			...(recipe && { recipe }),
			startTime,
			duration,
			partner: null,
			isMainTrack,
		};
		const sides = [
			{ element: outgoing, other: incoming, role: "out" as const },
			{ element: incoming, other: outgoing, role: "in" as const },
		];
		for (const { element, other, role } of sides) {
			const side: NodeTransition = { ...base, role };
			byElement.set(element.id, [...(byElement.get(element.id) ?? []), side]);
			pairs.push({ elementId: other.id, side });
		}
		if (outgoing.mediaId === incoming.mediaId) {
			streams.set(incoming.id, 1 - (streams.get(outgoing.id) ?? 0));
		}
	}

	return {
		byElement,
		streams,
		link: ({ nodes }) => {
			for (const { elementId, side } of pairs) {
				side.partner = nodes.get(elementId) ?? null;
			}
		},
	};
}

function buildTrackNodes({
	tracks,
	mainTrackId,
	mediaMap,
	canvasSize,
	isPreview,
}: {
	tracks: TimelineTrack[];
	mainTrackId: string;
	mediaMap: Map<string, MediaAsset>;
	canvasSize: TCanvasSize;
	isPreview?: boolean;
}): AnyBaseNode[] {
	const nodes: AnyBaseNode[] = [];

	for (const track of tracks) {
		const elements = getVisibleSortedElements({ track });
		const { byElement, streams, link } = getTrackTransitions({
			elements,
			isMainTrack: track.id === mainTrackId,
			mediaMap,
		});
		const clipNodes = new Map<string, VisualNode>();

		for (const element of elements) {
			if (element.type === "effect") {
				nodes.push(
					new EffectLayerNode({
						effectType: element.effectType,
						effectParams: element.params,
						timeOffset: element.startTime,
						duration: element.duration,
					}),
				);
				continue;
			}

			if (element.type === "video" || element.type === "image") {
				const mediaAsset = mediaMap.get(element.mediaId);
				if (!mediaAsset?.file || !mediaAsset?.url) {
					continue;
				}

				if (element.type === "video" && mediaAsset.type === "video") {
					const node = new VideoNode({
						mediaId: mediaAsset.id,
						url: mediaAsset.url,
						file: mediaAsset.file,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						retime: element.retime,
						transform: buildTransformFromParams({ params: element.params }),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: element.effects ?? [],
						masks: element.masks ?? [],
						transitions: byElement.get(element.id),
						stream: streams.get(element.id),
						isOpaque: true,
					});
					clipNodes.set(element.id, node);
					nodes.push(node);
				}
				if (element.type === "image" && mediaAsset.type === "image") {
					const node = new ImageNode({
						url: mediaAsset.url,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						transform: buildTransformFromParams({ params: element.params }),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: element.effects ?? [],
						masks: element.masks ?? [],
						transitions: byElement.get(element.id),
						isOpaque: mediaAsset.file.type === "image/jpeg",
						...(isPreview && {
							maxSourceSize: PREVIEW_MAX_IMAGE_SIZE,
						}),
					});
					clipNodes.set(element.id, node);
					nodes.push(node);
				}
			}

			if (element.type === "text") {
				nodes.push(
					new TextNode({
						...element,
						transform: buildTransformFromParams({ params: element.params }),
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						canvasCenter: { x: canvasSize.width / 2, y: canvasSize.height / 2 },
						canvasHeight: canvasSize.height,
						textBaseline: "middle",
						effects: element.effects ?? [],
					}),
				);
			}

			if (element.type === "sticker") {
				nodes.push(
					new StickerNode({
						stickerId: element.stickerId,
						intrinsicWidth: element.intrinsicWidth,
						intrinsicHeight: element.intrinsicHeight,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						transform: buildTransformFromParams({ params: element.params }),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: element.effects ?? [],
					}),
				);
			}

			if (element.type === "graphic") {
				nodes.push(
					new GraphicNode({
						definitionId: element.definitionId,
						params: element.params,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						transform: buildTransformFromParams({ params: element.params }),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: element.effects ?? [],
						masks: element.masks ?? [],
					}),
				);
			}
		}

		link({ nodes: clipNodes });
	}

	return nodes;
}

function buildBlurBackgroundNodes({
	track,
	mediaMap,
	blurIntensity,
}: {
	track: TimelineTrack | undefined;
	mediaMap: Map<string, MediaAsset>;
	blurIntensity: number;
}): AnyBaseNode[] {
	if (!track) {
		return [];
	}

	const nodes: AnyBaseNode[] = [];
	const elements = getVisibleSortedElements({ track });
	const { byElement, streams } = getTrackTransitions({
		elements,
		isMainTrack: true,
		mediaMap,
	});

	for (const element of elements) {
		if (element.type !== "video" && element.type !== "image") {
			continue;
		}

		const mediaAsset = mediaMap.get(element.mediaId);
		if (
			!mediaAsset?.file ||
			!mediaAsset?.url ||
			(mediaAsset.type !== "video" && mediaAsset.type !== "image")
		) {
			continue;
		}

		nodes.push(
			new BlurBackgroundNode({
				mediaId: mediaAsset.id,
				url: mediaAsset.url,
				file: mediaAsset.file,
				mediaType: mediaAsset.type,
				duration: element.duration,
				timeOffset: element.startTime,
				trimStart: element.trimStart,
				trimEnd: element.trimEnd,
				retime: element.type === "video" ? element.retime : undefined,
				blurIntensity,
				transitions: byElement.get(element.id),
				stream: streams.get(element.id),
			}),
		);
	}

	return nodes;
}

export type BuildSceneParams = {
	canvasSize: TCanvasSize;
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	duration: number;
	background: TBackground;
	isPreview?: boolean;
};

export function buildScene({
	canvasSize,
	tracks,
	mediaAssets,
	duration,
	background,
	isPreview,
}: BuildSceneParams) {
	const rootNode = new RootNode({ duration });
	const mediaMap = new Map(mediaAssets.map((m) => [m.id, m]));

	const visibleTracks = [
		...tracks.overlay.filter((track) => !("hidden" in track && track.hidden)),
		...(!tracks.main.hidden ? [tracks.main] : []),
	];
	const orderedTracksBottomToTop = visibleTracks.slice().reverse();
	const mainTrack = tracks.main.hidden ? undefined : tracks.main;

	const allNodes = buildTrackNodes({
		tracks: orderedTracksBottomToTop,
		mainTrackId: tracks.main.id,
		mediaMap,
		canvasSize,
		isPreview,
	});

	if (background.type === "blur") {
		const blurNodes = buildBlurBackgroundNodes({
			track: mainTrack,
			mediaMap,
			blurIntensity:
				background.blurIntensity ?? DEFAULT_BACKGROUND_BLUR_INTENSITY,
		});
		for (const node of blurNodes) {
			rootNode.add(node);
		}
	} else if (
		background.type === "color" &&
		background.color !== "transparent"
	) {
		rootNode.add(new ColorNode({ color: background.color }));
	}

	for (const node of allNodes) {
		rootNode.add(node);
	}

	return rootNode;
}
