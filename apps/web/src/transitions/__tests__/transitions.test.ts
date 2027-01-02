import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { SplitElementsCommand } from "@/commands/timeline/element/split-elements";
import { UpdateElementsCommand } from "@/commands/timeline/element/update-elements";
import { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import type { NodeTransition } from "@/services/renderer/nodes/visual-node";
import { VideoNode } from "@/services/renderer/nodes/video-node";
import { getVideoSourceSeconds } from "@/services/renderer/resolve";
import { buildScene } from "@/services/renderer/scene-builder";
import {
	coversOnCanvas,
	getMixArea,
	getTransitionLook,
} from "@/services/renderer/transition-look";
import type { SceneTracks, VideoElement } from "@/timeline";
import {
	buildTransition,
	findCuts,
	findTransitions,
	isMixTransition,
	LAYER_TRANSITIONS,
	TRANSITIONS,
	type ClipTransition,
	type LayerTransitionType,
} from "@/transitions";
import { RECIPE_MODELS } from "@/transitions/custom/recipe";
import { GL_TRANSITIONS } from "@/transitions/gl-transitions/shaders";
import { mediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";

const seconds = (value: number) =>
	mediaTime({ ticks: Math.round(value * TICKS_PER_SECOND) });
const canvas = { width: 1000, height: 500 };
const full = {
	centerX: 500,
	centerY: 250,
	width: 1000,
	height: 500,
	rotationDegrees: 0,
	flipX: false,
	flipY: false,
};

function clip(
	id: string,
	start: number,
	duration: number,
	transitionIn?: ClipTransition,
	mediaId = id,
): VideoElement {
	return {
		id,
		type: "video",
		name: id,
		mediaId,
		startTime: seconds(start),
		duration: seconds(duration),
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		params: {},
		transitionIn,
	};
}

const dissolve = (duration: number): ClipTransition => ({
	type: "dissolve",
	duration: seconds(duration),
});

function buildTracks(elements: VideoElement[]): SceneTracks {
	return {
		overlay: [],
		main: {
			id: "main",
			type: "video",
			name: "Main",
			muted: false,
			hidden: false,
			elements,
		},
		audio: [],
	};
}

describe("where transitions play", () => {
	test("only while the clips touch, whatever their order in the track", () => {
		const second = clip("b", 4, 4, dissolve(1));
		expect(findTransitions({ elements: [second, clip("a", 0, 4)] })).toMatchObject(
			[{ startTime: seconds(3.5), duration: seconds(1) }],
		);
		expect(findTransitions({ elements: [clip("a", 0, 3), second] })).toEqual([]);
		expect(findTransitions({ elements: [second] })).toEqual([]);
	});

	test("a gap smaller than a frame still counts as touching", () => {
		expect(
			findCuts({ elements: [clip("a", 0, 3.98), clip("b", 4, 4)] }),
		).toHaveLength(1);
	});

	test("the duration fits the shortest clip, so both ends never meet", () => {
		const elements = [
			clip("a", 0, 4),
			clip("b", 4, 1, dissolve(3)),
			clip("c", 5, 4, dissolve(3)),
		];
		const [first, second] = findTransitions({ elements });
		expect(first.duration).toBe(seconds(1));
		expect(first.startTime + first.duration).toBeLessThanOrEqual(
			second.startTime,
		);
	});

	test("changing the kind keeps the duration", () => {
		const [cut] = findCuts({
			elements: [clip("a", 0, 4), clip("b", 4, 4, dissolve(2))],
		});
		expect(buildTransition({ cut, type: "wipe" })).toEqual({
			type: "wipe",
			duration: seconds(2),
		});
	});

	test("an unknown kind from another version is ignored", () => {
		const unknown = { type: "spin", duration: seconds(1) } as never;
		expect(
			findTransitions({ elements: [clip("a", 0, 4), clip("b", 4, 4, unknown)] }),
		).toEqual([]);
	});
});

describe("how the clips look", () => {
	const lookAt = (
		type: LayerTransitionType,
		role: "in" | "out",
		progress: number,
	) =>
		getTransitionLook({
			type,
			role,
			progress,
			transform: full,
			otherTransform: full,
			isCovered: true,
			canvas,
		});

	test.each(LAYER_TRANSITIONS.map(({ type }) => [type]))(
		"%s starts on the first clip and ends on the second",
		(type) => {
			const isHidden = (role: "in" | "out", progress: number) => {
				const look = lookAt(type, role, progress);
				const isOutside =
					look.transform.centerX - look.transform.width / 2 >= canvas.width ||
					look.transform.centerX + look.transform.width / 2 <= 0;
				const isClipped = !!look.clip && look.clip.left >= look.clip.right;
				return look.opacity === 0 || isOutside || isClipped;
			};
			expect(isHidden("in", 0)).toBe(true);
			expect(isHidden("out", 0)).toBe(false);
			expect(lookAt(type, "out", 0)).toMatchObject({
				transform: full,
				opacity: 1,
				black: 0,
			});
			expect(lookAt(type, "in", 1)).toMatchObject({
				transform: full,
				opacity: 1,
				black: 0,
			});
		},
	);

	test("a first clip that stays visible around the second one fades away", () => {
		const params = {
			type: "dissolve" as const,
			role: "out" as const,
			transform: full,
			otherTransform: { ...full, width: 300 },
			isCovered: false,
			canvas,
		};
		expect(getTransitionLook({ ...params, progress: 1 }).opacity).toBe(0);
	});

	test("fade is fully black in the middle and wipe splits the canvas", () => {
		expect(lookAt("fade", "in", 0.5).black).toBe(1);
		expect(lookAt("wipe", "in", 0.5).clip).toEqual({ left: 0, right: 500 });
		expect(lookAt("wipe", "out", 0.5).clip).toEqual({ left: 500, right: 1000 });
	});

	test("covering ignores what is outside the canvas, not rotation", () => {
		const large = { ...full, width: 3000, height: 1500 };
		expect(coversOnCanvas({ top: full, bottom: large, canvas })).toBe(true);
		expect(
			coversOnCanvas({ top: { ...full, width: 300 }, bottom: full, canvas }),
		).toBe(false);
		expect(
			coversOnCanvas({
				top: { ...large, rotationDegrees: 30 },
				bottom: full,
				canvas,
			}),
		).toBe(false);
	});
});

describe("transitions of the user", () => {
	const recipe = { ...RECIPE_MODELS[1].values, id: "mine", name: "Minha" };
	const cutWith = (transitionIn: unknown) => [
		clip("a", 0, 4),
		clip("b", 4, 4, transitionIn as ClipTransition),
	];

	test("carry their recipe to the cut, also when they are changed", () => {
		const saved = { type: "custom", recipe, duration: seconds(1) };
		const [found] = findTransitions({ elements: cutWith(saved) });
		expect(found).toMatchObject({ type: "custom", recipe });
		expect(buildTransition({ cut: found, type: "custom", recipe })).toEqual({
			type: "custom",
			recipe,
			duration: seconds(1),
		});
		// And none stays behind in the other kinds
		expect(buildTransition({ cut: found, type: "cube" })).toEqual({
			type: "cube",
			duration: seconds(1),
		});
	});

	test("without a good recipe there is no transition", () => {
		for (const wrong of [undefined, {}, { ...recipe, name: 3 }]) {
			const saved = { type: "custom", recipe: wrong, duration: seconds(1) };
			expect(findTransitions({ elements: cutWith(saved) })).toEqual([]);
		}
	});
});

describe("transitions that mix the pictures", () => {
	test("every one of them is on the list, once", () => {
		const listed = TRANSITIONS.map(({ type }) => type);
		expect(new Set(listed).size).toBe(listed.length);
		expect(listed.filter(isMixTransition).sort().join()).toBe(
			Object.keys(GL_TRANSITIONS).sort().join(),
		);
		expect(isMixTransition("dissolve")).toBe(false);
	});

	test("take the part of the canvas that the clips take", () => {
		const small = { ...full, centerX: 200, width: 100, height: 50 };
		const area = (...transforms: (typeof full)[]) =>
			getMixArea({ transforms, canvas });
		expect(area(full, small)).toEqual({ x: 0, y: 0, width: 1000, height: 500 });
		expect(area(small)).toEqual({ x: 150, y: 225, width: 100, height: 50 });
		expect(area({ ...small, centerX: 0 })).toEqual({
			x: 0,
			y: 225,
			width: 50,
			height: 50,
		});
		expect(area({ ...small, centerX: 2000 })).toBeNull();
	});
});

describe("video outside its own time", () => {
	const params = {
		duration: seconds(2),
		trimStart: seconds(1),
		trimEnd: seconds(0.25),
	};
	const at = (clipTime: number) =>
		getVideoSourceSeconds({ params, clipTime: clipTime * TICKS_PER_SECOND });

	test("plays what was trimmed off, then holds a picture", () => {
		expect(at(-0.5)).toBeCloseTo(0.5);
		expect(at(-1.5)).toBe(0);
		expect(at(1)).toBeCloseTo(2);
		expect(at(2.1)).toBeCloseTo(3.1);
		expect(at(2.5)).toBeCloseTo(3.25 - 1 / 60);
	});
});

describe("scene", () => {
	test("knows both sides, and reads the same video twice", () => {
		const file = new File([], "video.mp4");
		const scene = buildScene({
			canvasSize: canvas,
			tracks: buildTracks([
				clip("a", 0, 4, undefined, "video"),
				clip("b", 4, 4, dissolve(1), "video"),
				clip("c", 8, 4, dissolve(1), "video"),
			]),
			mediaAssets: [
				{ id: "video", type: "video", name: "video", file, url: "blob:video" },
			] as MediaAsset[],
			duration: seconds(12),
			background: { type: "color", color: "#000000" },
		});
		const nodes = scene.children.filter((node) => node instanceof VideoNode);
		expect(nodes.map((node) => node.params.stream ?? 0)).toEqual([0, 1, 0]);
		const sides = nodes.map((node) =>
			(node.params.transitions ?? []).map(
				({ role, partner }: NodeTransition) =>
					[role, nodes.indexOf(partner as VideoNode)] as const,
			),
		);
		expect(sides).toEqual([
			[["out", 1]],
			[
				["in", 0],
				["out", 2],
			],
			[["in", 1]],
		]);
	});
});

describe("editing", () => {
	let restore = () => {};
	afterEach(() => restore());

	function mockEditor(initial: SceneTracks) {
		const state = { tracks: initial };
		const spy = spyOn(EditorCore, "getInstance").mockReturnValue({
			scenes: { getActiveScene: () => state },
			timeline: {
				updateTracks: (tracks: SceneTracks) => {
					state.tracks = tracks;
				},
			},
		} as unknown as EditorCore);
		restore = () => spy.mockRestore();
		return state;
	}

	test("splitting a clip does not repeat its transition", () => {
		const before = buildTracks([clip("a", 0, 4), clip("b", 4, 4, dissolve(1))]);
		const state = mockEditor(before);
		const command = new SplitElementsCommand({
			elements: [{ trackId: "main", elementId: "b" }],
			splitTime: seconds(6),
		});
		command.execute();
		const { elements } = state.tracks.main;
		expect(elements).toHaveLength(3);
		expect(findTransitions({ elements })).toHaveLength(1);
		command.undo();
		expect(state.tracks).toBe(before);
	});

	test("adding and removing a transition can be undone", () => {
		const before = buildTracks([clip("a", 0, 4), clip("b", 4, 4)]);
		const state = mockEditor(before);
		const update = (transitionIn: ClipTransition | undefined) =>
			new UpdateElementsCommand({
				updates: [{ trackId: "main", elementId: "b", patch: { transitionIn } }],
			});
		const add = update(dissolve(1));
		add.execute();
		expect(
			findTransitions({ elements: state.tracks.main.elements }),
		).toHaveLength(1);
		update(undefined).execute();
		expect(findTransitions({ elements: state.tracks.main.elements })).toEqual([]);
		add.undo();
		expect(state.tracks).toBe(before);
	});
});
