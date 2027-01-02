import { describe, expect, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, TScene, VideoElement } from "@/timeline";
import { buildTransition, type ClipCut } from "@/transitions";
import { mediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import { findUnusedOverlayAssets, getTransitionAssetId } from "../files";
import { getOverlayPose, type RecipeOverlay, readOverlay } from "../overlay";
import { getRecipeMoment, RECIPE_MODELS, readRecipe } from "../recipe";
import { withTransitionSounds } from "../sounds";

const overlay: RecipeOverlay = {
	fileId: "0123456789abcdef0123456789abcdef",
	kind: "video",
	name: "fumaça.webm",
	width: 1920,
	height: 1080,
	duration: 2,
	hasSound: true,
	isSoundOn: true,
	volume: 0.5,
	background: "black",
	size: 1,
	x: 0,
	y: 0,
	entrance: "none",
	swapAt: 0.3,
};
const recipe = { ...RECIPE_MODELS[0].values, id: "mine", name: "M", overlay };

const seconds = (value: number) =>
	mediaTime({ ticks: Math.round(value * TICKS_PER_SECOND) });
const clip = (id: string, start: number, own = {}): VideoElement => ({
	id,
	type: "video",
	name: id,
	mediaId: id,
	startTime: seconds(start),
	duration: seconds(4),
	trimStart: ZERO_MEDIA_TIME,
	trimEnd: ZERO_MEDIA_TIME,
	params: {},
	...own,
});
const buildTracks = ({ own = {}, track = {} } = {}): SceneTracks => ({
	overlay: [],
	main: {
		id: "main",
		name: "",
		type: "video",
		muted: false,
		hidden: false,
		elements: [
			clip("a", 0),
			clip("b", 4, {
				transitionIn: {
					type: "custom",
					recipe: { ...recipe, overlay: { ...overlay, ...own } },
					duration: seconds(1),
				},
			}),
		],
		...track,
	},
	audio: [],
});
const asset = (fileId: string) =>
	({
		id: getTransitionAssetId({ fileId }),
		name: "x",
		type: "video",
		ephemeral: true,
	}) as MediaAsset;

describe("readOverlay", () => {
	test("keeps what is good, also inside a recipe", () => {
		expect(readOverlay({ ...overlay })).toEqual(overlay);
		expect(readRecipe({ ...recipe })?.overlay).toEqual(overlay);
	});

	test("refuses what cannot be drawn", () => {
		for (const wrong of [
			{ fileId: "../../x" },
			{ kind: "audio" },
			{ width: 0 },
			{ duration: 0 },
			{ height: "1" },
		]) {
			expect(readOverlay({ ...overlay, ...wrong })).toBeNull();
		}
		expect(readRecipe({ ...recipe, overlay: 3 })).not.toBeNull();
	});

	test("brings wrong values back to what is possible", () => {
		expect(
			readOverlay({
				...overlay,
				size: 50,
				x: -9,
				volume: 7,
				swapAt: 1,
				duration: 999,
				background: "x",
				entrance: 1,
			}),
		).toMatchObject({
			size: 2,
			x: -1,
			volume: 1,
			swapAt: 0.95,
			duration: 10,
			background: "keep",
			entrance: "none",
		});
	});
});

describe("getOverlayPose", () => {
	const canvas = { width: 1000, height: 500 };
	const pose = (
		entrance: RecipeOverlay["entrance"],
		progress: number,
		direction = { x: -1, y: 0 },
	) =>
		getOverlayPose({
			overlay: { ...overlay, entrance },
			direction,
			progress,
			canvas,
		});

	test("covers the canvas when the clips change", () => {
		for (const entrance of ["none", "fade", "slide", "grow", "spin"] as const) {
			const there = pose(entrance, overlay.swapAt);
			expect(there.centerX).toBeCloseTo(500);
			expect(there.centerY).toBeCloseTo(250);
			expect(there.width).toBeCloseTo(1000);
			expect(there.height).toBeCloseTo(562.5);
			expect(there.angle).toBeCloseTo(0);
			expect(there.opacity).toBe(1);
		}
	});

	test("is not seen at both ends, unless it is always there", () => {
		expect(pose("none", 0).width).toBeCloseTo(1000);
		for (const progress of [0, 1]) {
			expect(pose("fade", progress).opacity).toBe(0);
			expect(pose("grow", progress).width).toBe(0);
			expect(pose("spin", progress).width).toBe(0);
		}
		// To the left: it comes from the right
		expect(pose("slide", 0).centerX - 500).toBeCloseTo(1000);
		expect(pose("slide", 1).centerX + 500).toBeCloseTo(0);
		expect(pose("slide", 0, { x: 0, y: 1 }).centerY + 281.25).toBeCloseTo(0);
	});
});

test("half of the change is done at the chosen moment", () => {
	const at = (progress: number) =>
		getRecipeMoment({ rhythm: "even", progress, swapAt: 0.3 }).done;
	expect(at(0)).toBe(0);
	expect(at(0.3)).toBeCloseTo(0.5);
	expect(at(1)).toBe(1);
});

test("a new transition lasts as long as its video", () => {
	const cut = {
		incoming: clip("b", 4),
		maxDuration: seconds(4),
	} as unknown as ClipCut;
	expect(buildTransition({ cut, type: "custom", recipe }).duration).toBe(
		seconds(2),
	);
});

describe("withTransitionSounds", () => {
	const mediaAssets = [asset(overlay.fileId)];

	test("adds the sound of the video, as fast as the picture", () => {
		const { audio } = withTransitionSounds({
			tracks: buildTracks(),
			mediaAssets,
		});
		expect(audio).toHaveLength(1);
		const [sound] = audio[0].elements;
		expect(sound).toMatchObject({
			startTime: seconds(3.5),
			duration: seconds(1),
			retime: { rate: 2 },
		});
		expect(sound.params.volume).toBeCloseTo(-6.02, 1);
	});

	test("changes nothing when there is nothing to hear", () => {
		for (const tracks of [
			buildTracks({ own: { isSoundOn: false } }),
			buildTracks({ own: { volume: 0 } }),
			buildTracks({ own: { hasSound: false } }),
			buildTracks({ track: { muted: true } }),
			buildTracks({ track: { hidden: true } }),
		]) {
			expect(withTransitionSounds({ tracks, mediaAssets })).toBe(tracks);
		}
		const tracks = buildTracks();
		expect(withTransitionSounds({ tracks, mediaAssets: [] })).toBe(tracks);
	});
});

test("only finds files of transitions that no cut uses", () => {
	const other = "f".repeat(32);
	const media = { id: "a", ephemeral: false } as MediaAsset;
	const unused = findUnusedOverlayAssets({
		scenes: [{ tracks: buildTracks() } as TScene],
		assets: [media, asset(overlay.fileId), asset(other)],
	});
	expect(unused.map(({ id }) => id)).toEqual([`transition-${other}`]);
});
