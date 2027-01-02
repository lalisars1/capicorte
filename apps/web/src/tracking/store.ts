import { toast } from "sonner";
import { create } from "zustand";
import { getElementLocalTime } from "@/animation";
import type { ElementAnimations } from "@/animation/types";
import type { EditorCore } from "@/core";
import { buildTransformFromParams } from "@/rendering";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import type {
	GraphicElement,
	StickerElement,
	TextElement,
	TimelineElement,
} from "@/timeline";
import { roundMediaTime, TICKS_PER_SECOND } from "@/wasm";
import { type CanvasRect, followObject } from "./follow-video";
import {
	buildFollowAnimations,
	type FollowPose,
	MOTION_PATHS,
	type MotionPoint,
} from "./motion";

export type FollowingElement = TextElement | StickerElement | GraphicElement;

interface ClipRef {
	trackId: string;
	elementId: string;
}

/** Kept while the app is open, to adjust the result without a new analysis. */
interface FollowSession {
	animations: ElementAnimations | undefined;
	points: MotionPoint[];
	pose: FollowPose;
	wasLost: boolean;
	/** Every result written for these points; anything else is the user's work */
	versions: Set<string>;
}

interface TrackingState {
	phase: "idle" | "marking" | "tracking";
	target: ClipRef | null;
	progress: number;
	message: { elementId: string; text: string } | null;
	smoothness: number;
	followSize: boolean;
}

export const useTrackingStore = create<TrackingState>(() => ({
	phase: "idle",
	target: null,
	progress: 0,
	message: null,
	smoothness: 40,
	followSize: false,
}));

const sessions = new Map<string, FollowSession>();
let running: AbortController | null = null;

function describeMotion(animations: ElementAnimations | undefined): string {
	return JSON.stringify(MOTION_PATHS.map((path) => animations?.[path] ?? null));
}

/** The clip as it is saved, without a change that is still being dragged. */
function findElement({
	editor,
	target,
}: {
	editor: EditorCore;
	target: ClipRef;
}): TimelineElement | null {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return null;
	const track = [...tracks.overlay, tracks.main].find(
		({ id }) => id === target.trackId,
	);
	const elements: TimelineElement[] = track?.elements ?? [];
	return elements.find(({ id }) => id === target.elementId) ?? null;
}

export function startMarking({
	editor,
	target,
}: {
	editor: EditorCore;
	target: ClipRef;
}): void {
	if (useTrackingStore.getState().phase === "tracking") return;
	editor.playback.pause();
	useTrackingStore.setState({ phase: "marking", target, message: null });
}

export function cancelMarking(): void {
	if (useTrackingStore.getState().phase !== "marking") return;
	useTrackingStore.setState({ phase: "idle", target: null });
}

export function cancelTracking(): void {
	running?.abort();
}

function getFailureText(
	status: "no-video" | "too-small" | "plain",
): string {
	if (status === "no-video") {
		return "Não há vídeo nesse lugar. Marque um objeto que aparece em um vídeo.";
	}
	if (status === "too-small") {
		return "A área ficou pequena demais. Marque o objeto inteiro.";
	}
	return "Essa área é lisa demais para seguir. Marque algo com mais detalhes.";
}

export async function trackArea({
	editor,
	area,
}: {
	editor: EditorCore;
	area: CanvasRect;
}): Promise<void> {
	const { target } = useTrackingStore.getState();
	const element = target && findElement({ editor, target });
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	const canvas = editor.project.getActive()?.settings.canvasSize;
	if (!target || !element || !tracks || !canvas) {
		cancelMarking();
		return;
	}

	const finish = (text: string | null) =>
		useTrackingStore.setState({
			phase: "idle",
			target: null,
			message: text ? { elementId: target.elementId, text } : null,
		});
	const startTime = editor.playback.getCurrentTime();
	const controller = new AbortController();
	running = controller;
	useTrackingStore.setState({ phase: "tracking", progress: 0 });
	try {
		const result = await followObject({
			tracks,
			assets: editor.media.getAssets(),
			canvas,
			area,
			startTime,
			clipStart: element.startTime,
			clipEnd: element.startTime + element.duration,
			signal: controller.signal,
			onProgress: (progress) => useTrackingStore.setState({ progress }),
		});
		if (result.status === "cancelled") return finish(null);
		if (result.status !== "done") return finish(getFailureText(result.status));

		const current = findElement({ editor, target });
		if (!current) return finish(null);

		const first = result.points[0];
		const last = result.points[result.points.length - 1];
		const session = createSession({
			element: current,
			points: result.points,
			wasLost: result.stop === "lost",
		});
		sessions.set(target.elementId, session);
		save({ editor, target, session });

		if (result.stop === "lost") {
			editor.playback.seek({
				time: roundMediaTime({ time: current.startTime + last.time }),
			});
			const seconds = ((last.time - first.time) / TICKS_PER_SECOND)
				.toFixed(1)
				.replace(".", ",");
			const text = `Segui por ${seconds} s e perdi o objeto. Avance até ele aparecer de novo e marque outra vez para continuar.`;
			toast.warning(text);
			return finish(text);
		}
		finish(
			result.stop === "video-end"
				? "Pronto: segue o objeto até o fim do vídeo."
				: "Pronto: segue o objeto até o fim do clipe.",
		);
	} catch (error) {
		console.error("Failed to follow the object:", error);
		finish("Não foi possível analisar este vídeo.");
	} finally {
		if (running === controller) running = null;
	}
}

function createSession({
	element,
	points,
	wasLost,
}: {
	element: TimelineElement;
	points: MotionPoint[];
	wasLost: boolean;
}): FollowSession {
	const first = points[0];
	const { position, scaleX, scaleY } = resolveTransformAtTime({
		baseTransform: buildTransformFromParams({ params: element.params }),
		animations: element.animations,
		localTime: first.time,
	});
	const pose: FollowPose = {
		offsetX: position.x - first.x,
		offsetY: position.y - first.y,
		scaleX,
		scaleY,
	};

	// Marked again after losing it: the clip waited where the object was last
	// seen, and has to go back to its place next to the object
	const previous = sessions.get(element.id);
	if (
		previous?.wasLost &&
		previous.versions.has(describeMotion(element.animations))
	) {
		const lastSeen = previous.points[previous.points.length - 1];
		if (first.time > lastSeen.time) {
			const growth = lastSeen.size / previous.points[0].size;
			pose.offsetX = previous.pose.offsetX * growth;
			pose.offsetY = previous.pose.offsetY * growth;
		}
	}
	return {
		animations: element.animations,
		points,
		pose,
		wasLost,
		versions: new Set(),
	};
}

function buildVersion({
	session,
}: {
	session: FollowSession;
}): ElementAnimations | undefined {
	const { smoothness, followSize } = useTrackingStore.getState();
	return buildFollowAnimations({
		animations: session.animations,
		points: session.points,
		pose: session.pose,
		smoothness,
		followSize,
		ticksPerSecond: TICKS_PER_SECOND,
	});
}

function save({
	editor,
	target,
	session,
}: {
	editor: EditorCore;
	target: ClipRef;
	session: FollowSession;
}): void {
	const animations = buildVersion({ session });
	editor.timeline.updateElements({
		updates: [{ ...target, patch: { animations } }],
	});
	session.versions.add(
		describeMotion(findElement({ editor, target })?.animations),
	);
}

/** Changes a setting and, if the clip still has our movement, the movement. */
export function adjustFollowing({
	editor,
	target,
	settings,
	isFinal,
}: {
	editor: EditorCore;
	target: ClipRef;
	settings: Partial<Pick<TrackingState, "smoothness" | "followSize">>;
	isFinal: boolean;
}): void {
	useTrackingStore.setState(settings);
	const session = sessions.get(target.elementId);
	const element = findElement({ editor, target });
	if (!session || !element) return;
	if (!session.versions.has(describeMotion(element.animations))) return;

	if (isFinal) {
		editor.timeline.discardPreview();
		save({ editor, target, session });
		return;
	}
	editor.timeline.previewElements({
		updates: [{ ...target, updates: { animations: buildVersion({ session }) } }],
	});
}

export function hasMotion({ element }: { element: TimelineElement }): boolean {
	return MOTION_PATHS.some((path) => element.animations?.[path]);
}

/** Leaves the clip standing where it is now. */
export function removeMotion({
	editor,
	target,
}: {
	editor: EditorCore;
	target: ClipRef;
}): void {
	const element = findElement({ editor, target });
	if (!element) return;
	const { position, scaleX, scaleY } = resolveTransformAtTime({
		baseTransform: buildTransformFromParams({ params: element.params }),
		animations: element.animations,
		localTime: getElementLocalTime({
			timelineTime: editor.playback.getCurrentTime(),
			elementStartTime: element.startTime,
			elementDuration: element.duration,
		}),
	});
	const animations = { ...element.animations };
	for (const path of MOTION_PATHS) delete animations[path];
	const patch = {
		animations,
		params: {
			...element.params,
			"transform.positionX": position.x,
			"transform.positionY": position.y,
			"transform.scaleX": scaleX,
			"transform.scaleY": scaleY,
		},
	} as Partial<TimelineElement>;
	editor.timeline.updateElements({ updates: [{ ...target, patch }] });
	sessions.delete(target.elementId);
	useTrackingStore.setState({ message: null });
}
