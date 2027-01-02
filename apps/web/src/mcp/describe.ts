import { effectsRegistry, registerDefaultEffects } from "@/effects";
import { frameRateToFloat } from "@/fps/utils";
import { graphicsRegistry, registerDefaultGraphics } from "@/graphics";
import type { MediaAsset } from "@/media/types";
import type { ParamDefinition, ParamValues } from "@/params";
import { getBuiltInElementParams, getElementParams } from "@/params/registry";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { TRANSITION_GROUPS } from "@/transitions";
import { useMyTransitionsStore } from "@/transitions/custom/store";
import { TICKS_PER_SECOND } from "@/wasm";

export function toSeconds(ticks: number): number {
	return Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
}

/** From the front to the back of the picture, then the sounds. */
export function listTracks({ tracks }: { tracks: SceneTracks }): TimelineTrack[] {
	return [...tracks.overlay, tracks.main, ...tracks.audio];
}

/** Everything that can be changed in this clip. */
export function getClipParams({
	element,
}: {
	element: TimelineElement;
}): readonly ParamDefinition[] {
	registerDefaultEffects();
	registerDefaultGraphics();
	if (element.type === "effect") {
		return effectsRegistry.has(element.effectType)
			? effectsRegistry.get(element.effectType).params
			: [];
	}
	const params = getElementParams({ element });
	return element.type === "graphic" && graphicsRegistry.has(element.definitionId)
		? [...params, ...graphicsRegistry.get(element.definitionId).params]
		: params;
}

function describeValues({
	params,
	values,
}: {
	params: readonly ParamDefinition[];
	values: ParamValues;
}): ParamValues | undefined {
	const changed = params.filter(
		({ key, default: normal }) =>
			values[key] !== undefined && (key === "content" || values[key] !== normal),
	);
	if (changed.length === 0) return undefined;
	return Object.fromEntries(changed.map(({ key }) => [key, values[key]]));
}

/** Values that are the normal ones are left out, which keeps it short. */
export function describeClip({ element }: { element: TimelineElement }) {
	const rate = "retime" in element ? (element.retime?.rate ?? 1) : 1;
	const animated = Object.entries(element.animations ?? {})
		.filter(([, channel]) => channel)
		.map(([path]) => path);
	return {
		id: element.id,
		type: element.type,
		name: element.name,
		start: toSeconds(element.startTime),
		end: toSeconds(element.startTime + element.duration),
		...("mediaId" in element && { media_id: element.mediaId }),
		...(element.trimStart > 0 && { from: toSeconds(element.trimStart) }),
		...(rate !== 1 && { speed: rate }),
		...("hidden" in element && element.hidden && { hidden: true }),
		...("isSourceAudioEnabled" in element &&
			element.isSourceAudioEnabled === false && { sound_removed: true }),
		...(element.type === "effect" && { effect: element.effectType }),
		...("transitionIn" in element &&
			element.transitionIn && {
				transition_in: {
					type: element.transitionIn.type,
					...(element.transitionIn.recipe && {
						name: element.transitionIn.recipe.name,
					}),
					duration: toSeconds(element.transitionIn.duration),
				},
			}),
		...("effects" in element &&
			element.effects?.length && {
				effects: element.effects.map(({ id, type, enabled, params }) => ({
					id,
					type,
					...(!enabled && { enabled }),
					values: params,
				})),
			}),
		values: describeValues({
			params: getClipParams({ element }),
			values: element.params,
		}),
		...(animated.length > 0 && { animated }),
	};
}

export function describeMedia({ asset }: { asset: MediaAsset }) {
	return {
		id: asset.id,
		type: asset.type,
		name: asset.name,
		...(asset.duration && { duration: Math.round(asset.duration * 1000) / 1000 }),
		...(asset.width && { width: asset.width, height: asset.height }),
		...(asset.type === "video" && asset.hasAudio === false && { has_sound: false }),
	};
}

export function describeProject({
	project,
	tracks,
	assets,
	duration,
}: {
	project: TProject;
	tracks: SceneTracks;
	assets: MediaAsset[];
	duration: number;
}) {
	const { canvasSize, fps, background } = project.settings;
	return {
		id: project.metadata.id,
		name: project.metadata.name,
		...canvasSize,
		fps: Math.round(frameRateToFloat(fps) * 1000) / 1000,
		background: background.type === "color" ? background.color : "blur",
		duration: toSeconds(duration),
		media: assets.map((asset) => describeMedia({ asset })),
		tracks: listTracks({ tracks })
			.filter((track) => track.elements.length > 0 || track.id === tracks.main.id)
			.map((track) => ({
				id: track.id,
				type: track.type,
				...(track.id === tracks.main.id && { main: true }),
				...("hidden" in track && track.hidden && { hidden: true }),
				...("muted" in track && track.muted && { muted: true }),
				clips: (track.elements as TimelineElement[])
					.toSorted((a, b) => a.startTime - b.startTime)
					.map((element) => describeClip({ element })),
			})),
	};
}

function describeParam(param: ParamDefinition) {
	return {
		key: param.key,
		name: param.label,
		type: param.type,
		normal: param.default,
		...(param.type === "number" && { min: param.min, max: param.max }),
		...(param.type === "select" && {
			options: param.options.map(({ value }) => value),
		}),
	};
}

export const MY_TRANSITION_PREFIX = "custom:";

export function describeOptions() {
	registerDefaultEffects();
	registerDefaultGraphics();
	const values = (type: TimelineElement["type"]) =>
		getBuiltInElementParams({ type }).map(describeParam);
	return {
		transitions: [
			...TRANSITION_GROUPS.flatMap(({ items }) =>
				items.map(({ type, name }) => ({ type, name })),
			),
			// The ones that the user made
			...useMyTransitionsStore.getState().items.map(({ id, recipe }) => ({
				type: `${MY_TRANSITION_PREFIX}${id}`,
				name: recipe.name,
			})),
		],
		effects: effectsRegistry.getAll().map(({ type, name, params }) => ({
			type,
			name,
			values: params.map(describeParam),
		})),
		clip_values: {
			video: values("video"),
			audio: values("audio"),
			text: values("text"),
			image_and_sticker: "Os mesmos de video, sem volume e muted",
		},
		shape_values: Object.fromEntries(
			graphicsRegistry
				.getAll()
				.map(({ id, params }) => [id, params.map(describeParam)]),
		),
		notes:
			"volume é em decibéis: 0 é o normal, -6 é metade e -60 é quase mudo. fontFamily aceita as fontes do sistema e as do Google Fonts.",
	};
}
