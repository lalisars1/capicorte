import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { ConvertVideoToAudioCommand } from "@/commands/timeline/element/convert-video-to-audio";
import { EditorCore } from "@/core";
import type { SceneTracks, VideoElement } from "@/timeline";
import { buildMoveGroup, resolveGroupMove } from "@/timeline/group-move";
import { applyElementUpdate } from "@/timeline/update-pipeline";
import { mediaTime, ZERO_MEDIA_TIME } from "@/wasm";

const ticks = (value: number) => mediaTime({ ticks: value });

function buildClip({
	id,
	startTime,
}: {
	id: string;
	startTime: number;
}): VideoElement {
	return {
		id,
		type: "video",
		name: id,
		mediaId: "media",
		startTime: ticks(startTime),
		duration: ticks(100),
		trimStart: ticks(30),
		trimEnd: ZERO_MEDIA_TIME,
		params: { volume: 0.5 },
	};
}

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

function moveOnMainTrack({
	tracks,
	elementId,
	to,
}: {
	tracks: SceneTracks;
	elementId: string;
	to: number;
}) {
	const ref = { trackId: "main", elementId };
	const group = buildMoveGroup({
		anchorRef: ref,
		selectedElements: [ref],
		tracks,
	});
	if (!group) throw new Error("No group");
	return resolveGroupMove({
		group,
		tracks,
		anchorStartTime: ticks(to),
		target: { kind: "existingTrack", anchorTargetTrackId: "main" },
	});
}

describe("clips on the main track", () => {
	test("the only clip can be moved away from the start", () => {
		const tracks = buildTracks([buildClip({ id: "a", startTime: 0 })]);
		const result = moveOnMainTrack({ tracks, elementId: "a", to: 250 });
		expect(result?.moves[0].newStartTime).toBe(ticks(250));
	});

	test("a clip stays where it is dropped before another one", () => {
		const tracks = buildTracks([
			buildClip({ id: "a", startTime: 0 }),
			buildClip({ id: "b", startTime: 300 }),
		]);
		const result = moveOnMainTrack({ tracks, elementId: "a", to: 150 });
		expect(result?.moves[0].newStartTime).toBe(ticks(150));
	});

	test("clips cannot overlap", () => {
		const tracks = buildTracks([
			buildClip({ id: "a", startTime: 0 }),
			buildClip({ id: "b", startTime: 300 }),
		]);
		expect(moveOnMainTrack({ tracks, elementId: "a", to: 250 })).toBeNull();
	});

	test("changing the start of the first clip keeps the asked time", () => {
		const element = buildClip({ id: "a", startTime: 0 });
		const tracks = buildTracks([element]);
		const updated = applyElementUpdate({
			element,
			patch: { startTime: ticks(40) },
			context: { tracks, trackId: "main" },
		});
		expect(updated.startTime).toBe(ticks(40));
	});
});

describe("ConvertVideoToAudioCommand", () => {
	afterEach(() => {
		EditorCore.reset();
	});

	test("swaps the video for its sound and can be undone", () => {
		const editor = EditorCore.getInstance();
		const original = buildTracks([buildClip({ id: "a", startTime: 200 })]);
		let tracks = original;
		spyOn(editor.scenes, "getActiveScene").mockImplementation(
			() => ({ tracks }) as ReturnType<typeof editor.scenes.getActiveScene>,
		);
		spyOn(editor.timeline, "updateTracks").mockImplementation((next) => {
			tracks = next;
		});
		spyOn(editor.media, "getAssets").mockImplementation(
			() =>
				[{ id: "media", type: "video", hasAudio: true }] as ReturnType<
					typeof editor.media.getAssets
				>,
		);

		const command = new ConvertVideoToAudioCommand({
			trackId: "main",
			elementId: "a",
		});
		const result = command.execute();

		expect(tracks.main.elements).toHaveLength(0);
		expect(tracks.audio).toHaveLength(1);
		const [audio] = tracks.audio[0].elements;
		expect(audio).toMatchObject({
			type: "audio",
			mediaId: "media",
			startTime: ticks(200),
			duration: ticks(100),
			trimStart: ticks(30),
			params: { volume: 0.5 },
		});
		expect(result?.selection?.selectedElements).toEqual([
			{ trackId: tracks.audio[0].id, elementId: audio.id },
		]);

		command.undo();
		expect(tracks).toBe(original);
	});
});
