import {
	type Command,
	InsertElementCommand,
	UpdateProjectSettingsCommand,
} from "@/commands";
import { clampCanvasDimension } from "@/canvas/resolution";
import type { EditorCore } from "@/core";
import { buildDefaultEffectInstance, effectsRegistry, registerDefaultEffects } from "@/effects";
import type { Effect } from "@/effects/types";
import { EXPORT_FORMAT_VALUES, EXPORT_QUALITY_VALUES } from "@/export";
import { DEFAULT_EXPORT_OPTIONS } from "@/export/defaults";
import { saveExportedVideo } from "@/export/save";
import { loadFontAtlas, loadFonts } from "@/fonts/google-fonts";
import { isLocalFont, readInstalledFonts } from "@/fonts/installed-fonts";
import { SYSTEM_FONTS } from "@/fonts/system-fonts";
import { floatToFrameRate } from "@/fps/utils";
import { processMediaAssets } from "@/media/processing";
import type { ParamValues } from "@/params";
import { getBuiltInElementParams } from "@/params/registry";
import type { TProjectSettings } from "@/project/types";
import { buildConstantRetime, clampRetimeRate } from "@/retime";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildScene } from "@/services/renderer/scene-builder";
import { resolveStickerId, resolveStickerIntrinsicSize, searchAll } from "@/stickers";
import { parseShapeStickerId } from "@/stickers/providers/shapes";
import {
	buildElementFromMedia,
	buildGraphicElement,
	buildStickerElement,
	buildTextElement,
	type CreateTimelineElement,
	isRetimableElement,
	isVisualElement,
	type TimelineElement,
	type TimelineTrack,
} from "@/timeline";
import { toElementDurationTicks } from "@/timeline/creation";
import { computeGroupResize, type GroupResizeMember } from "@/timeline/group-resize";
import { hasMotion, removeMotion, startMarking, trackArea, useTrackingStore } from "@/tracking/store";
import {
	buildTransition,
	type TransitionChoice,
	clampTransitionDuration,
	findCuts,
	TRANSITIONS,
} from "@/transitions";
import { addOverlayToProject } from "@/transitions/custom/files";
import { useMyTransitionsStore } from "@/transitions/custom/store";
import {
	type MediaTime,
	mediaTimeFromSeconds,
	roundFrameTime,
	roundMediaTime,
	TICKS_PER_SECOND,
	ZERO_MEDIA_TIME,
} from "@/wasm";
import { type McpAnswer, type McpContent, mcpApi } from "./api";
import {
	describeClip,
	describeMedia,
	describeOptions,
	MY_TRANSITION_PREFIX,
	describeProject,
	getClipParams,
	listTracks,
	toSeconds,
} from "./describe";
import { readParamValues, ToolError, ToolInput } from "./input";
import { isBeingReplaced } from "@/project/replacing";
import { leaveProject, type Navigate, showProject, waitForEditor } from "./project";

interface ToolContext {
	editor: EditorCore;
	input: ToolInput;
	navigate: Navigate;
}

/** Text goes out as it is, pictures as content, and the rest as JSON. */
type ToolResult = string | McpContent[] | object;
type Tool = (context: ToolContext) => ToolResult | Promise<ToolResult>;

interface Clip {
	track: TimelineTrack;
	element: TimelineElement;
	ref: { trackId: string; elementId: string };
}

const MAX_SECONDS = 24 * 60 * 60;
const AT = { min: 0, max: MAX_SECONDS };
const LASTS = { min: 0.01, max: MAX_SECONDS };
const DEFAULT_PICTURE_WIDTH = 960;
/** Less than the time after which an AI's program gives up on an answer. */
const EXPORT_WAIT_MS = 25_000;

const MIME_TYPES: Record<string, string> = {
	mp4: "video/mp4",
	m4v: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	mkv: "video/x-matroska",
	avi: "video/x-msvideo",
	mp3: "audio/mpeg",
	wav: "audio/wav",
	m4a: "audio/mp4",
	aac: "audio/aac",
	ogg: "audio/ogg",
	opus: "audio/ogg",
	flac: "audio/flac",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	bmp: "image/bmp",
	svg: "image/svg+xml",
	avif: "image/avif",
	ico: "image/x-icon",
};

function getProject({ editor }: { editor: EditorCore }) {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!project || !scene) {
		throw new ToolError(
			"Nenhum projeto aberto. Use list_projects e open_project, ou create_project.",
		);
	}
	return { project, tracks: scene.tracks };
}

function findClip({ editor, id }: { editor: EditorCore; id: string }): Clip {
	for (const track of listTracks(getProject({ editor }))) {
		const elements: TimelineElement[] = track.elements;
		const element = elements.find((item) => item.id === id);
		if (element) {
			return { track, element, ref: { trackId: track.id, elementId: id } };
		}
	}
	throw new ToolError(
		`Não há clipe com o id ${id}. Os ids mudam depois de cortes: veja get_project.`,
	);
}

const clipNow = ({ editor, id }: { editor: EditorCore; id: string }) =>
	describeClip({ element: findClip({ editor, id }).element });

/** The switch of the timeline that closes gaps belongs to the user. */
function withGaps<T>({
	editor,
	closeGaps = false,
	run,
}: {
	editor: EditorCore;
	closeGaps?: boolean;
	run: () => T;
}): T {
	const { command } = editor;
	const before = command.isRippleEnabled;
	command.isRippleEnabled = closeGaps;
	try {
		return run();
	} finally {
		command.isRippleEnabled = before;
	}
}

const execute = ({ editor, command }: { editor: EditorCore; command: Command }) =>
	withGaps({ editor, run: () => editor.command.execute({ command }) });

function patchClip({
	editor,
	clip,
	patch,
}: {
	editor: EditorCore;
	clip: Clip;
	patch: Partial<TimelineElement>;
}) {
	withGaps({
		editor,
		run: () =>
			editor.timeline.updateElements({ updates: [{ ...clip.ref, patch }] }),
	});
	return clipNow({ editor, id: clip.element.id });
}

function getFrame({ editor }: { editor: EditorCore }): number {
	const { fps } = getProject({ editor }).project.settings;
	return (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
}

function toFrameTime({
	editor,
	seconds,
}: {
	editor: EditorCore;
	seconds: number;
}): MediaTime {
	const { fps } = getProject({ editor }).project.settings;
	return roundFrameTime({ time: mediaTimeFromSeconds({ seconds }), fps });
}

/**
 * Clips may end between two frames but start on whole ones, so a start that
 * touches the clip before it may have to wait for the next frame.
 */
function findFreeStart({
	editor,
	track,
	start,
	duration,
	ignored = [],
}: {
	editor: EditorCore;
	track: TimelineTrack;
	start: MediaTime;
	duration: number;
	ignored?: string[];
}): MediaTime {
	const frame = getFrame({ editor });
	const elements: TimelineElement[] = track.elements;
	const others = elements.filter(({ id }) => !ignored.includes(id));
	let free = start;
	for (const other of others) {
		const end = other.startTime + other.duration;
		if (free < end && end - free < frame && other.startTime < free) {
			free = roundMediaTime({ time: free + frame });
		}
	}
	const blocking = others.find(
		(other) =>
			free < other.startTime + other.duration &&
			free + duration > other.startTime,
	);
	if (blocking) {
		throw new ToolError(
			`Não cabe na faixa ${track.id}: de ${toSeconds(free)} a ${toSeconds(free + duration)} s esbarra no clipe ${blocking.id}, que vai de ${toSeconds(blocking.startTime)} a ${toSeconds(blocking.startTime + blocking.duration)} s. Mova esse clipe, mude o tempo ou use outra faixa.`,
		);
	}
	return free;
}

function findTrack({ editor, id }: { editor: EditorCore; id: string }) {
	const track = listTracks(getProject({ editor })).find((item) => item.id === id);
	if (!track) throw new ToolError(`Não há faixa com o id ${id}. Veja get_project.`);
	return track;
}

function insertClip({
	editor,
	element,
	trackId,
}: {
	editor: EditorCore;
	element: CreateTimelineElement;
	trackId?: string;
}) {
	const command = new InsertElementCommand({
		element,
		placement: trackId
			? { mode: "explicit", trackId }
			: { mode: "auto" },
	});
	execute({ editor, command });
	if (!command.getTrackId()) {
		throw new ToolError("Esse tipo de clipe não pode ficar nessa faixa.");
	}
	return {
		track_id: command.getTrackId(),
		clip: clipNow({ editor, id: command.getElementId() }),
	};
}

async function loadFont({ family }: { family: string }): Promise<void> {
	if (isLocalFont({ family })) return;
	await readInstalledFonts();
	if (isLocalFont({ family })) return;
	const atlas = await loadFontAtlas();
	if (atlas && !atlas.fonts[family]) {
		throw new ToolError(
			`A fonte "${family}" não existe aqui. Use uma instalada no computador, uma do Google Fonts, com o nome exato, ou uma destas: ${[...SYSTEM_FONTS].join(", ")}.`,
		);
	}
	await loadFonts({ families: [family] });
}

async function loadFontOf({ values }: { values: ParamValues }): Promise<void> {
	if (typeof values.fontFamily === "string") {
		await loadFont({ family: values.fontFamily });
	}
}

/** Where a new text or sticker goes and for how long it stays. */
function readPlace({ editor, input }: { editor: EditorCore; input: ToolInput }) {
	const seconds = input.optionalNumber("duration", LASTS);
	const x = input.optionalNumber("x");
	const y = input.optionalNumber("y");
	return {
		startTime: toFrameTime({ editor, seconds: input.number("start", AT) }),
		...(seconds !== undefined && {
			duration: readDuration({ editor, seconds }),
		}),
		params: {
			...(x !== undefined && { "transform.positionX": x }),
			...(y !== undefined && { "transform.positionY": y }),
		} as ParamValues,
	};
}

/** Never shorter than a frame. */
function readDuration({
	editor,
	seconds,
}: {
	editor: EditorCore;
	seconds: number;
}): MediaTime {
	return roundMediaTime({
		time: Math.max(toFrameTime({ editor, seconds }), getFrame({ editor })),
	});
}

function canShowSticker({ id }: { id: string }): Promise<boolean> {
	return new Promise((resolve) => {
		const image = new Image();
		image.onload = () => resolve(true);
		image.onerror = () => resolve(false);
		try {
			image.src = resolveStickerId({ stickerId: id });
		} catch {
			resolve(false);
		}
	});
}

function readEffectValues({ type, input }: { type: string; input: ToolInput }) {
	return readParamValues({ input, params: effectsRegistry.get(type).params });
}

function findEffects({ clip }: { clip: Clip }): Effect[] {
	if (!isVisualElement(clip.element)) {
		throw new ToolError("Só clipes que aparecem na imagem têm efeitos.");
	}
	return clip.element.effects ?? [];
}

function findEffect({ clip, id }: { clip: Clip; id: string }) {
	const effects = findEffects({ clip });
	const effect = effects.find((item) => item.id === id);
	if (!effect) throw new ToolError(`Este clipe não tem o efeito ${id}. Veja get_project.`);
	return { effects, effect };
}

function findFollowingClip({ editor, input }: { editor: EditorCore; input: ToolInput }) {
	const clip = findClip({ editor, id: input.text("clip_id") });
	if (!["text", "sticker", "graphic"].includes(clip.element.type)) {
		throw new ToolError("Só textos, adesivos e formas podem seguir um objeto.");
	}
	return clip;
}

function readMomentOf({
	editor,
	clip: { element },
	seconds,
}: {
	editor: EditorCore;
	clip: Clip;
	seconds: number;
}): MediaTime {
	const time = toFrameTime({ editor, seconds });
	if (time < element.startTime || time >= element.startTime + element.duration) {
		throw new ToolError(
			`O clipe aparece de ${toSeconds(element.startTime)} a ${toSeconds(element.startTime + element.duration)} s. Escolha um momento dentro disso.`,
		);
	}
	return time;
}

function stepHistory({
	input,
	canStep,
	step,
}: {
	input: ToolInput;
	canStep: () => boolean;
	step: () => void;
}): number {
	const steps = Math.round(input.optionalNumber("steps", { min: 1, max: 50 }) ?? 1);
	let done = 0;
	while (done < steps && canStep()) {
		step();
		done++;
	}
	return done;
}

function toBase64({ blob }: { blob: Blob }): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1]);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

/** An id alone only gives the name in English. */
const stickerNames = new Map<string, string>();

let currentExport: { done: Promise<void>; outcome: McpAnswer | null } | null = null;

async function waitForExport({ editor }: { editor: EditorCore }) {
	if (!currentExport) throw new ToolError("Nenhuma exportação foi começada por aqui.");
	await Promise.race([
		currentExport.done,
		new Promise((resolve) => setTimeout(resolve, EXPORT_WAIT_MS)),
	]);
	if (currentExport.outcome) return currentExport.outcome.content;
	const percent = Math.round(editor.project.getExportState().progress * 100);
	return `Ainda exportando: ${percent}%. Use export_status para acompanhar.`;
}

async function exportVideo({
	editor,
	format,
	quality,
}: {
	editor: EditorCore;
	format: (typeof EXPORT_FORMAT_VALUES)[number];
	quality: (typeof EXPORT_QUALITY_VALUES)[number];
}): Promise<string> {
	const { project } = getProject({ editor });
	const result = await editor.project.export({
		options: {
			...DEFAULT_EXPORT_OPTIONS,
			format,
			quality,
			fps: project.settings.fps,
		},
	});
	editor.project.clearExportState();
	if (result.cancelled) return "A exportação foi cancelada.";
	if (!result.success || !result.buffer) {
		throw new ToolError(`A exportação falhou: ${result.error ?? "erro desconhecido"}`);
	}
	const place = await saveExportedVideo({
		buffer: result.buffer,
		name: project.metadata.name,
		format,
	});
	return `Vídeo pronto em ${place}`;
}

const tools: Record<string, Tool> = {
	get_project: ({ editor }) => {
		const { project, tracks } = getProject({ editor });
		return describeProject({
			project,
			tracks,
			// Without the files that only belong to transitions
			assets: editor.media.getAssets().filter(({ ephemeral }) => !ephemeral),
			duration: editor.timeline.getTotalDuration(),
		});
	},

	see_frames: async ({ editor, input }) => {
		const { project, tracks } = getProject({ editor });
		if (editor.project.getExportState().isExporting) {
			throw new ToolError("Não dá para ver quadros durante a exportação.");
		}
		const duration = editor.timeline.getTotalDuration();
		if (duration === 0) throw new ToolError("A linha do tempo está vazia.");
		const times = input.list("times");
		if (times.length > 6) throw new ToolError("Peça no máximo 6 momentos por vez.");
		const moments = times.map((seconds) =>
			new ToolInput({ seconds }).number("seconds", AT),
		);

		const { canvasSize, fps, background } = project.settings;
		const node = buildScene({
			tracks,
			mediaAssets: editor.media.getAssets(),
			duration,
			canvasSize,
			background,
		});
		const renderer = new CanvasRenderer({ ...canvasSize, fps });
		const width = Math.min(
			canvasSize.width,
			input.optionalNumber("width", { min: 160, max: 1920 }) ?? DEFAULT_PICTURE_WIDTH,
		);
		const canvas = document.createElement("canvas");
		canvas.width = Math.round(width);
		canvas.height = Math.round((width * canvasSize.height) / canvasSize.width);

		const content: McpContent[] = [];
		const last = editor.timeline.getLastFrameTime();
		for (const seconds of moments) {
			const time = Math.min(toFrameTime({ editor, seconds }), last);
			canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
			await renderer.renderToCanvas({ node, time, targetCanvas: canvas });
			const blob = await new Promise<Blob | null>((resolve) => {
				canvas.toBlob(resolve, "image/jpeg", 0.85);
			});
			if (!blob) throw new ToolError("Não foi possível criar a imagem.");
			content.push(
				{ type: "text", text: `${toSeconds(time)} s` },
				{ type: "image", mimeType: "image/jpeg", data: await toBase64({ blob }) },
			);
		}
		return content;
	},

	list_options: () => describeOptions(),

	list_projects: async ({ editor }) => {
		await editor.project.loadAllProjects();
		const open = editor.project.getActiveOrNull()?.metadata.id;
		return {
			projects: editor.project
				.getSavedProjects()
				.toSorted((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
				.map(({ id, name, duration, updatedAt }) => ({
					id,
					name,
					duration: toSeconds(duration),
					updated: updatedAt.toISOString(),
					...(id === open && { open: true }),
				})),
		};
	},

	open_project: async ({ editor, input, navigate }) => {
		const id = input.text("project_id");
		if (editor.project.getActiveOrNull()?.metadata.id === id) {
			return "Este projeto já está aberto.";
		}
		if (isBeingReplaced({ projectId: id })) {
			throw new ToolError(
				"Este projeto está vindo do Google Drive agora. Tente de novo quando terminar.",
			);
		}
		await editor.project.loadAllProjects();
		if (!editor.project.getSavedProjects().some((project) => project.id === id)) {
			throw new ToolError(`Não há projeto com o id ${id}. Veja list_projects.`);
		}
		await leaveProject({ editor });
		await showProject({ editor, id, navigate });
		return "Projeto aberto. Veja o que há nele com get_project.";
	},

	create_project: async ({ editor, input, navigate }) => {
		const name = input.text("name").trim().slice(0, 100);
		const settings = readSize({ input });
		await leaveProject({ editor });
		const id = await editor.project.createNewProject({ name });
		await showProject({ editor, id, navigate });
		if (settings) {
			await editor.project.updateSettings({
				settings: { ...settings(editor), canvasSizeMode: "custom" },
				pushHistory: false,
			});
			editor.save.markDirty();
		}
		return describeProject({
			...getProject({ editor }),
			assets: [],
			duration: 0,
		});
	},

	set_project: ({ editor, input }) => {
		getProject({ editor });
		const fps = input.optionalNumber("fps", { min: 1, max: 240 });
		const background = input.optionalText("background");
		if (background && !CSS.supports("color", background)) {
			throw new ToolError("background precisa ser uma cor, como #101010.");
		}
		const settings: Partial<TProjectSettings> = {
			...readSize({ input })?.(editor),
			...(fps !== undefined && { fps: floatToFrameRate(fps) }),
			...(background && { background: { type: "color", color: background } }),
		};
		if (Object.keys(settings).length === 0) {
			throw new ToolError("Diga o que mudar: width, height, fps ou background.");
		}
		execute({ editor, command: new UpdateProjectSettingsCommand(settings) });
		const now = getProject({ editor }).project.settings;
		return {
			...now.canvasSize,
			fps: now.fps.numerator / now.fps.denominator,
			background: now.background,
		};
	},

	list_files: async ({ input }) => {
		const { folders } = await mcpApi.getStatus();
		if (folders.length === 0) {
			throw new ToolError(
				"Nenhuma pasta foi liberada. Peça para a pessoa liberar uma em Configurações > IA, ou colocar os arquivos no projeto.",
			);
		}
		const files = await mcpApi.findFiles({
			folder: input.optionalText("folder"),
			search: input.optionalText("search") ?? "",
		});
		return { allowed_folders: folders, files };
	},

	import_file: async ({ editor, input }) => {
		const { project } = getProject({ editor });
		const path = input.text("path");
		const name = path.split(/[\\/]/).pop() ?? path;
		const type = MIME_TYPES[name.split(".").pop()?.toLowerCase() ?? ""];
		if (!type) throw new ToolError("Só vídeos, fotos e áudios podem ser importados.");
		const blob = await mcpApi.read({ path });
		const [asset] = await processMediaAssets({
			files: [new File([blob], name, { type })],
		});
		const isReadable =
			asset && (asset.type === "audio" ? asset.duration : asset.width);
		if (!isReadable) {
			throw new ToolError("O Capicorte não conseguiu abrir este arquivo.");
		}
		// The user may have left the project in the meantime
		if (editor.project.getActiveOrNull()?.metadata.id !== project.metadata.id) {
			throw new ToolError("O projeto foi fechado antes de a importação terminar.");
		}
		const added = await editor.media.addMediaAsset({
			projectId: project.metadata.id,
			asset,
		});
		if (!added) throw new ToolError("Não foi possível guardar o arquivo no projeto.");
		return describeMedia({ asset: added });
	},

	add_clip: ({ editor, input }) => {
		const { tracks } = getProject({ editor });
		const id = input.text("media_id");
		const asset = editor.media.getAssets().find((item) => item.id === id);
		if (!asset) throw new ToolError(`Não há arquivo com o id ${id}. Veja get_project.`);

		const from = input.optionalNumber("from", AT) ?? 0;
		const seconds = input.optionalNumber("duration", LASTS);
		const whole = toElementDurationTicks({ seconds: asset.duration });
		const trimStart = toFrameTime({ editor, seconds: from });
		if (asset.type !== "image" && trimStart >= whole) {
			throw new ToolError(`O arquivo só tem ${toSeconds(whole)} s.`);
		}
		const wanted =
			seconds === undefined ? null : readDuration({ editor, seconds });
		const element = buildElementFromMedia({
			mediaId: asset.id,
			mediaType: asset.type,
			name: asset.name,
			duration: whole,
			startTime: ZERO_MEDIA_TIME,
		});
		if (asset.type === "image") {
			element.duration = wanted ?? whole;
		} else {
			const rest = whole - trimStart;
			const duration = Math.min(wanted ?? rest, rest);
			element.trimStart = trimStart;
			element.duration = roundMediaTime({ time: duration });
			element.trimEnd = roundMediaTime({ time: rest - duration });
		}

		const start = input.optionalNumber("start", AT);
		const isAtEnd = start === undefined && asset.type !== "audio";
		const trackId = input.optionalText("track_id") ?? (isAtEnd ? tracks.main.id : undefined);
		const track = trackId ? findTrack({ editor, id: trackId }) : null;
		const end = isAtEnd
			? Math.max(
					0,
					...(track?.elements ?? []).map((item) => item.startTime + item.duration),
				)
			: 0;
		element.startTime = toFrameTime({
			editor,
			seconds: start ?? end / TICKS_PER_SECOND,
		});
		if (track) {
			element.startTime = findFreeStart({
				editor,
				track,
				start: element.startTime,
				duration: element.duration,
			});
		}
		return insertClip({ editor, element, trackId });
	},

	add_text: async ({ editor, input }) => {
		getProject({ editor });
		const { params, ...place } = readPlace({ editor, input });
		const values = input.has("values")
			? readParamValues({
					input: input.object("values"),
					params: getBuiltInElementParams({ type: "text" }),
				})
			: {};
		const content = input.text("text");
		await loadFontOf({ values });
		return insertClip({
			editor,
			element: {
				...buildTextElement({
					raw: {
						name: content.split("\n")[0].slice(0, 40),
						params: { ...values, ...params, content },
					},
					startTime: place.startTime,
				}),
				...place,
			} as CreateTimelineElement,
		});
	},

	search_stickers: async ({ input }) => {
		const { sections } = await searchAll({ query: input.text("query"), limit: 60 });
		for (const { id, name } of sections.flatMap(({ items }) => items)) {
			stickerNames.set(id, name);
		}
		return {
			stickers: sections.flatMap(({ title, items }) =>
				items.map(({ id, name }) => ({ id, name, group: title })),
			),
		};
	},

	add_sticker: async ({ editor, input }) => {
		getProject({ editor });
		const id = input.text("sticker_id");
		const { params, ...place } = readPlace({ editor, input });
		const scale = input.optionalNumber("scale", { min: 0.01, max: 100 });
		const shape = id.startsWith("shapes:") ? parseShapeStickerId({ stickerId: id }) : null;
		let element: CreateTimelineElement;
		if (shape) {
			element = buildGraphicElement({
				definitionId: shape.definitionId,
				name: shape.name,
				startTime: place.startTime,
				params: shape.params,
			});
		} else {
			if (!(await canShowSticker({ id }))) {
				throw new ToolError(`Não há adesivo com o id ${id}. Use search_stickers.`);
			}
			const size = await resolveStickerIntrinsicSize({ stickerId: id });
			element = buildStickerElement({
				stickerId: id,
				name: stickerNames.get(id),
				startTime: place.startTime,
				intrinsicWidth: size.width,
				intrinsicHeight: size.height,
			});
		}
		return insertClip({
			editor,
			element: {
				...element,
				...place,
				params: {
					...element.params,
					...params,
					...(scale !== undefined && {
						"transform.scaleX": scale,
						"transform.scaleY": scale,
					}),
				},
			} as CreateTimelineElement,
		});
	},

	update_clip: async ({ editor, input }) => {
		const id = input.text("clip_id");
		const values = readParamValues({
			input: input.object("values"),
			params: getClipParams(findClip({ editor, id })),
		});
		if (values.content === "") {
			throw new ToolError("Um texto não pode ficar vazio. Use delete_clips.");
		}
		await loadFontOf({ values });
		const clip = findClip({ editor, id });
		const animations: Record<string, unknown> = clip.element.animations ?? {};
		const animated = Object.keys(values).find((key) => animations[key]);
		if (animated) {
			throw new ToolError(
				`"${animated}" muda durante o clipe, então um valor só não teria efeito. Se ele segue um objeto, use stop_following antes.`,
			);
		}
		return patchClip({
			editor,
			clip,
			patch: { params: { ...clip.element.params, ...values } },
		});
	},

	split_clip: ({ editor, input }) => {
		const clip = findClip({ editor, id: input.text("clip_id") });
		const time = readMomentOf({ editor, clip, seconds: input.number("time", AT) });
		if (time === clip.element.startTime) {
			throw new ToolError("O corte precisa ser depois do começo do clipe.");
		}
		const [right] = withGaps({
			editor,
			run: () =>
				editor.timeline.splitElements({ elements: [clip.ref], splitTime: time }),
		});
		return {
			left: clipNow({ editor, id: clip.element.id }),
			right: clipNow({ editor, id: right.elementId }),
		};
	},

	trim_clip: ({ editor, input }) => {
		const clip = findClip({ editor, id: input.text("clip_id") });
		const { element, track, ref } = clip;
		const start = input.optionalNumber("start", AT);
		const end = input.optionalNumber("end", AT);
		if (start === undefined && end === undefined) {
			throw new ToolError("Diga o novo começo (start), o novo fim (end) ou os dois.");
		}
		if (start !== undefined && end !== undefined && end <= start) {
			throw new ToolError("O fim precisa ser depois do começo.");
		}
		const elements: TimelineElement[] = track.elements;
		const others = elements.filter(({ id }) => id !== element.id);
		const before = others
			.filter((other) => other.startTime < element.startTime)
			.map((other) => other.startTime + other.duration);
		const after = others
			.filter((other) => other.startTime > element.startTime)
			.map((other) => other.startTime);
		let member: GroupResizeMember = {
			...ref,
			startTime: element.startTime,
			duration: element.duration,
			trimStart: element.trimStart,
			trimEnd: element.trimEnd,
			sourceDuration: element.sourceDuration,
			retime: isRetimableElement(element) ? element.retime : undefined,
			leftNeighborBound: before.length
				? roundMediaTime({ time: Math.max(...before) })
				: null,
			rightNeighborBound: after.length
				? roundMediaTime({ time: Math.min(...after) })
				: null,
		};
		const { fps } = getProject({ editor }).project.settings;
		const resize = (side: "left" | "right", from: number, seconds: number) => {
			const { updates } = computeGroupResize({
				members: [member],
				side,
				deltaTime: roundMediaTime({
					time: toFrameTime({ editor, seconds }) - from,
				}),
				fps,
			});
			member = { ...member, ...updates[0].patch };
		};
		// The end first when it grows, so that there is room for the new start
		const moveEnd = () =>
			end !== undefined && resize("right", member.startTime + member.duration, end);
		const moveStart = () =>
			start !== undefined && resize("left", member.startTime, start);
		if (end !== undefined && end > toSeconds(element.startTime + element.duration)) {
			moveEnd();
			moveStart();
		} else {
			moveStart();
			moveEnd();
		}
		const { trimStart, trimEnd, startTime, duration } = member;
		const result = patchClip({
			editor,
			clip,
			patch: { trimStart, trimEnd, startTime, duration },
		});
		const isShort =
			(start !== undefined && Math.abs(result.start - start) > 0.1) ||
			(end !== undefined && Math.abs(result.end - end) > 0.1);
		return isShort
			? {
					clip: result,
					note: "Parou antes do pedido: o arquivo acaba aí ou há outro clipe no caminho.",
				}
			: { clip: result };
	},

	move_clips: ({ editor, input }) => {
		const moves = input.list("moves").map((item) => {
			const move = new ToolInput(item);
			const clip = findClip({ editor, id: move.text("clip_id") });
			const trackId = move.optionalText("track_id");
			const track = trackId ? findTrack({ editor, id: trackId }) : clip.track;
			if (track.type !== clip.track.type) {
				throw new ToolError(
					`O clipe ${clip.element.id} só pode ir para outra faixa do tipo ${clip.track.type}.`,
				);
			}
			const start = toFrameTime({ editor, seconds: move.number("start", AT) });
			return { clip, track, start };
		});
		const ids = moves.map(({ clip }) => clip.element.id);
		if (new Set(ids).size !== ids.length) {
			throw new ToolError("Há um clipe repetido na lista.");
		}
		// Against the clips that stay, and then against each other
		const placed: { id: string; trackId: string; start: number; end: number }[] = [];
		const planned = moves
			.toSorted((a, b) => a.start - b.start)
			.map(({ clip, track, start }) => {
				const { id, duration } = clip.element;
				const previous = placed
					.filter((other) => other.trackId === track.id)
					.reduce((latest, other) => Math.max(latest, other.end), 0);
				const frame = getFrame({ editor });
				const isTouching = start < previous && previous - start < frame;
				if (start < previous && !isTouching) {
					throw new ToolError(
						`O clipe ${id} começaria em ${toSeconds(start)} s, mas outro movido para a mesma faixa só termina em ${toSeconds(previous)} s.`,
					);
				}
				const free = findFreeStart({
					editor,
					track,
					start: isTouching ? roundMediaTime({ time: start + frame }) : start,
					duration,
					ignored: ids,
				});
				placed.push({ id, trackId: track.id, start: free, end: free + duration });
				return {
					sourceTrackId: clip.track.id,
					targetTrackId: track.id,
					elementId: id,
					newStartTime: free,
				};
			});
		withGaps({
			editor,
			run: () => editor.timeline.moveElements({ moves: planned }),
		});
		return { clips: ids.map((id) => clipNow({ editor, id })) };
	},

	delete_clips: ({ editor, input }) => {
		const clips = input.list("clip_ids").map((id) => {
			if (typeof id !== "string") throw new ToolError("clip_ids precisa ter textos.");
			return findClip({ editor, id });
		});
		withGaps({
			editor,
			closeGaps: input.flag("close_gap"),
			run: () =>
				editor.timeline.deleteElements({ elements: clips.map(({ ref }) => ref) }),
		});
		return {
			deleted: clips.length,
			duration: toSeconds(editor.timeline.getTotalDuration()),
		};
	},

	set_speed: ({ editor, input }) => {
		const clip = findClip({ editor, id: input.text("clip_id") });
		const { element, track } = clip;
		if (!isRetimableElement(element)) {
			throw new ToolError("Só vídeos e áudios têm velocidade.");
		}
		const rate = clampRetimeRate({ rate: input.number("speed", { min: 0.01, max: 5 }) });
		const maintainPitch = input.has("keep_pitch")
			? input.flag("keep_pitch")
			: (element.retime?.maintainPitch ?? false);
		findFreeStart({
			editor,
			track,
			start: element.startTime,
			duration: Math.floor((element.duration * (element.retime?.rate ?? 1)) / rate) - 1,
			ignored: [element.id],
		});
		return patchClip({
			editor,
			clip,
			patch: {
				retime:
					rate === 1 && !maintainPitch
						? undefined
						: buildConstantRetime({ rate, maintainPitch }),
			},
		});
	},

	add_effect: ({ editor, input }) => {
		registerDefaultEffects();
		const clip = findClip({ editor, id: input.text("clip_id") });
		const effects = findEffects({ clip });
		const type = input.text("effect");
		if (!effectsRegistry.has(type)) {
			const known = effectsRegistry.getAll().map((effect) => effect.type);
			throw new ToolError(`Não há efeito "${type}". Os tipos são: ${known.join(", ")}.`);
		}
		const values = input.has("values")
			? readEffectValues({ type, input: input.object("values") })
			: {};
		const effect = buildDefaultEffectInstance({ effectType: type });
		return patchClip({
			editor,
			clip,
			patch: {
				effects: [
					...effects,
					{ ...effect, params: { ...effect.params, ...values } },
				],
			},
		});
	},

	update_effect: ({ editor, input }) => {
		registerDefaultEffects();
		const clip = findClip({ editor, id: input.text("clip_id") });
		const { effects, effect } = findEffect({ clip, id: input.text("effect_id") });
		const values = readEffectValues({
			type: effect.type,
			input: input.object("values"),
		});
		return patchClip({
			editor,
			clip,
			patch: {
				effects: effects.map((item) =>
					item === effect
						? { ...item, params: { ...item.params, ...values } }
						: item,
				),
			},
		});
	},

	remove_effect: ({ editor, input }) => {
		const clip = findClip({ editor, id: input.text("clip_id") });
		const { effects, effect } = findEffect({ clip, id: input.text("effect_id") });
		return patchClip({
			editor,
			clip,
			patch: { effects: effects.filter((item) => item !== effect) },
		});
	},

	set_transition: async ({ editor, input }) => {
		const clip = findClip({ editor, id: input.text("clip_id") });
		const type = input.text("transition");
		if (type === "none") {
			return patchClip({ editor, clip, patch: { transitionIn: undefined } });
		}
		const recipe = useMyTransitionsStore
			.getState()
			.items.find(({ id }) => type === `${MY_TRANSITION_PREFIX}${id}`)?.recipe;
		const option: TransitionChoice | undefined = recipe
			? { type: "custom", recipe }
			: TRANSITIONS.find((item) => item.type === type);
		if (!option) {
			throw new ToolError(
				`Não há transição "${type}". Os tipos são: ${TRANSITIONS.map((item) => item.type).join(", ")}.`,
			);
		}
		const cut = findCuts({ elements: clip.track.elements }).find(
			({ incoming }) => incoming.id === clip.element.id,
		);
		if (!cut) {
			throw new ToolError(
				"Não há um vídeo ou foto encostado antes deste clipe na mesma faixa. Encoste os dois com move_clips.",
			);
		}
		await addOverlayToProject({ editor, recipe });
		const transition = buildTransition({
			cut,
			type: option.type,
			recipe: option.recipe,
		});
		const seconds = input.optionalNumber("duration", { min: 0.1, max: 5 });
		if (seconds !== undefined) {
			transition.duration = clampTransitionDuration({
				duration: seconds * TICKS_PER_SECOND,
				maxDuration: cut.maxDuration,
			});
		}
		return patchClip({ editor, clip, patch: { transitionIn: transition } });
	},

	follow_object: async ({ editor, input }) => {
		const clip = findFollowingClip({ editor, input });
		const time = readMomentOf({ editor, clip, seconds: input.number("time", AT) });
		const area = input.object("area");
		const part = { min: 0, max: 1 };
		const { width, height } = getProject({ editor }).project.settings.canvasSize;
		if (useTrackingStore.getState().phase === "tracking") {
			throw new ToolError("Já há um objeto sendo seguido. Espere terminar.");
		}
		useTrackingStore.setState({
			followSize: input.flag("follow_size"),
			smoothness: input.optionalNumber("smoothness", { min: 0, max: 100 }) ?? 40,
		});
		startMarking({ editor, target: clip.ref });
		editor.playback.seek({ time });
		await trackArea({
			editor,
			area: {
				x: area.number("x", part) * width,
				y: area.number("y", part) * height,
				width: area.number("width", part) * width,
				height: area.number("height", part) * height,
			},
		});
		const { message } = useTrackingStore.getState();
		const text = message?.elementId === clip.element.id ? message.text : "";
		const { element } = findClip({ editor, id: clip.element.id });
		if (element.animations === clip.element.animations) {
			throw new ToolError(text || "O objeto não foi seguido.");
		}
		return `${text} Confira alguns momentos com see_frames.`;
	},

	stop_following: ({ editor, input }) => {
		const clip = findFollowingClip({ editor, input });
		if (!hasMotion(clip)) throw new ToolError("Este clipe não está seguindo nada.");
		const seconds = input.optionalNumber("time", AT);
		editor.playback.seek({
			time:
				seconds === undefined
					? clip.element.startTime
					: readMomentOf({ editor, clip, seconds }),
		});
		withGaps({ editor, run: () => removeMotion({ editor, target: clip.ref }) });
		return clipNow({ editor, id: clip.element.id });
	},

	undo: ({ editor, input }) => {
		getProject({ editor });
		const done = stepHistory({
			input,
			canStep: () => editor.command.canUndo(),
			step: () => editor.command.undo(),
		});
		return done ? `Desfeito: ${done}. Veja como ficou com get_project.` : "Não há nada para desfazer.";
	},

	redo: ({ editor, input }) => {
		getProject({ editor });
		const done = withGaps({
			editor,
			run: () =>
				stepHistory({
					input,
					canStep: () => editor.command.canRedo(),
					step: () => editor.command.redo(),
				}),
		});
		return done ? `Refeito: ${done}. Veja como ficou com get_project.` : "Não há nada para refazer.";
	},

	export_video: ({ editor, input }) => {
		getProject({ editor });
		if (editor.project.getExportState().isExporting) {
			throw new ToolError("Já há uma exportação em andamento.");
		}
		if (editor.timeline.getTotalDuration() === 0) {
			throw new ToolError("A linha do tempo está vazia.");
		}
		const format = input.optionalText("format") ?? DEFAULT_EXPORT_OPTIONS.format;
		const quality = input.optionalText("quality") ?? DEFAULT_EXPORT_OPTIONS.quality;
		const knownFormat = EXPORT_FORMAT_VALUES.find((value) => value === format);
		const knownQuality = EXPORT_QUALITY_VALUES.find((value) => value === quality);
		if (!knownFormat || !knownQuality) {
			throw new ToolError("Esse formato ou qualidade não existe.");
		}
		editor.playback.pause();
		const work: NonNullable<typeof currentExport> = {
			outcome: null,
			done: Promise.resolve(),
		};
		work.done = exportVideo({
			editor,
			format: knownFormat,
			quality: knownQuality,
		})
			.then(toAnswer, toFailure)
			.then((outcome) => {
				work.outcome = outcome;
			});
		currentExport = work;
		return waitForExport({ editor });
	},

	export_status: ({ editor }) => waitForExport({ editor }),

	cancel_export: ({ editor }) => {
		if (!editor.project.getExportState().isExporting) {
			throw new ToolError("Nenhuma exportação em andamento.");
		}
		editor.project.cancelExport();
		return "Cancelando a exportação.";
	},
};

/** The size is checked first and applied once there is a project. */
function readSize({ input }: { input: ToolInput }) {
	const limits = { min: 16, max: 4096 };
	const width = input.optionalNumber("width", limits);
	const height = input.optionalNumber("height", limits);
	if (width === undefined && height === undefined) return null;
	return (editor: EditorCore): Partial<TProjectSettings> => {
		const { canvasSize } = getProject({ editor }).project.settings;
		const size = {
			width: clampCanvasDimension(width ?? canvasSize.width),
			height: clampCanvasDimension(height ?? canvasSize.height),
		};
		return {
			canvasSize: size,
			canvasSizeMode: "custom",
			lastCustomCanvasSize: size,
		};
	};
}

function toAnswer(result: ToolResult): McpAnswer {
	if (Array.isArray(result)) return { content: result };
	const text = typeof result === "string" ? result : JSON.stringify(result);
	return { content: [{ type: "text", text }] };
}

const ERROR_TEXTS: Record<string, string> = {
	"not-allowed":
		"Este caminho não existe ou não está em uma pasta liberada. Veja list_files. A pessoa libera pastas em Configurações > IA.",
	"not-media": "Só vídeos, fotos e áudios podem ser importados.",
};

function toFailure(error: unknown): McpAnswer {
	const message = error instanceof Error ? error.message : String(error);
	if (!(error instanceof ToolError) && !ERROR_TEXTS[message]) {
		console.error("MCP tool failed:", error);
	}
	const text =
		ERROR_TEXTS[message] ??
		(error instanceof ToolError ? message : `Algo deu errado no Capicorte: ${message}`);
	return { content: [{ type: "text", text }], isError: true };
}

export async function runTool({
	editor,
	navigate,
	tool,
	values,
}: {
	editor: EditorCore;
	navigate: Navigate;
	tool: string;
	values: unknown;
}): Promise<McpAnswer> {
	try {
		if (!Object.hasOwn(tools, tool)) {
			throw new ToolError(`Esta versão do Capicorte não conhece ${tool}.`);
		}
		await waitForEditor({ editor });
		const input = new ToolInput(values ?? {});
		return toAnswer(await tools[tool]({ editor, input, navigate }));
	} catch (error) {
		return toFailure(error);
	}
}
