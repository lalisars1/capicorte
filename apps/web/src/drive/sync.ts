import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { replaceProject } from "@/project/replacing";
import { storageService } from "@/services/storage/service";
import { generateUUID } from "@/utils/id";
import {
	getFileId,
	getLibraryFile,
	saveLibraryFile,
} from "@/transitions/custom/files";
import { MAX_OVERLAY_BYTES } from "@/transitions/custom/overlay";
import {
	type MyTransition,
	saveMyTransition,
} from "@/transitions/custom/store";
import { type DriveFile, type OnProgress, driveApi } from "./api";
import { buildPackage, parsePackage } from "./package";
import {
	buildTransitionFile,
	type DriveTransition,
	parseTransitionFile,
} from "./transitions";
import { trackNewProject } from "./unfinished";

/** The marks of the files of the app on the Drive. */
const KIND = "capicorte";
const DATA_NAME = "projeto.json";
/** What passes in front of the clips in some transitions. */
const OVERLAY_KIND = "transition-file";
/** Which copy of each project this computer saved or opened last. */
const KNOWN_KEY = "capicorte-drive-known";

export interface DriveProject {
	projectId: string;
	name: string;
	savedAt: Date | null;
	folder: DriveFile;
	data: DriveFile;
}

interface Transfer {
	onStart: (args: { totalBytes: number }) => void;
	onProgress: OnProgress;
	signal: AbortSignal;
}

function readKnown(): Record<string, string> {
	try {
		const known: unknown = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "{}");
		return typeof known === "object" && known !== null
			? (known as Record<string, string>)
			: {};
	} catch {
		return {};
	}
}

function remember({
	projectId,
	file,
}: {
	projectId: string;
	file: DriveFile;
}) {
	localStorage.setItem(
		KNOWN_KEY,
		JSON.stringify({ ...readKnown(), [projectId]: file.md5Checksum ?? "" }),
	);
}

/** A search may take some seconds to find what was just made. */
const RECENT_MS = 60_000;
const recent = new Map<string, { file: DriveFile; time: number }>();

const getRecentKey = ({
	marks,
	parent,
}: {
	marks: Record<string, string>;
	parent?: string;
}) => JSON.stringify([marks, parent]);

/** Without it, saving twice in a row could make everything twice. */
async function findOne({
	marks,
	parent,
}: {
	marks: Record<string, string>;
	parent?: string;
}): Promise<DriveFile | undefined> {
	const [found] = await driveApi.find({ marks, parent });
	return found ?? getRecent({ marks, parent });
}

function getRecent(args: { marks: Record<string, string>; parent?: string }) {
	const made = recent.get(getRecentKey(args));
	return made && Date.now() - made.time < RECENT_MS ? made.file : undefined;
}

const getMediaMarks = ({ mediaId }: { mediaId: string }) => ({
	[KIND]: "media",
	mediaId,
});

function addRecent({
	marks,
	parent,
	file,
}: {
	marks: Record<string, string>;
	parent?: string;
	file: DriveFile;
}) {
	recent.set(getRecentKey({ marks, parent }), { file, time: Date.now() });
}

/** A search may also go on finding these for a while. */
const trashed = new Set<string>();

/** Another account has other files. */
export function forgetRecentFiles() {
	recent.clear();
	trashed.clear();
}

let folderQueue: Promise<unknown> = Promise.resolve();

async function getFolder({
	kind,
	name,
	parent,
}: {
	kind: string;
	name: string;
	parent?: string;
}): Promise<string> {
	const find = async () => {
		const marks = { [KIND]: kind };
		const found = await findOne({ marks });
		if (found) return found.id;
		const file = await driveApi.createFolder({ name, marks, parent });
		addRecent({ marks, file });
		return file.id;
	};
	// One after the other, so that two uploads do not make the same folder
	const folder = folderQueue.then(find, find);
	folderQueue = folder;
	return folder;
}

const getRootFolder = () => getFolder({ kind: "root", name: "Capicorte" });

export async function listDriveProjects(): Promise<DriveProject[]> {
	const [folders, files] = await Promise.all([
		driveApi.find({ marks: { [KIND]: "project" } }),
		driveApi.find({ marks: { [KIND]: "data" } }),
	]);
	const seen = new Set<string>();
	// The newest come first, in case two computers made the same one at once
	return files.flatMap((data) => {
		const folder = folders.find(({ id }) => data.parents?.includes(id));
		const projectId = folder?.appProperties?.projectId;
		if (!folder || !projectId || seen.has(projectId)) return [];
		seen.add(projectId);
		return {
			projectId,
			name: folder.name,
			savedAt: data.modifiedTime ? new Date(data.modifiedTime) : null,
			folder,
			data,
		};
	});
}

/**
 * Sends a project, and of its media only what is not there yet. Throws
 * "conflict" if the copy there is not the one that this computer knows.
 * Returns the names of the media that are neither here nor there any more.
 */
export async function saveProjectToDrive({
	projectId,
	shouldReplace,
	onStart,
	onProgress,
	signal,
}: Transfer & { projectId: string; shouldReplace: boolean }): Promise<
	string[]
> {
	const project = await storageService.readProjectRecord({ id: projectId });
	if (!project) throw new Error("failed: no project");
	const records = await storageService.readMediaRecords({ projectId });
	const media = records.flatMap(({ metadata, file }) =>
		file ? { metadata, file } : [],
	);
	const { name } = project.metadata;

	const marks = { [KIND]: "project", projectId };
	const dataMarks = { [KIND]: "data" };
	let folder = await findOne({ marks });
	const found =
		folder && (await findOne({ marks: dataMarks, parent: folder.id }));
	const data = found && (await driveApi.get({ id: found.id }));
	if (data && !shouldReplace && data.md5Checksum !== readKnown()[projectId]) {
		throw new Error("conflict");
	}
	if (!folder) {
		const parent = await getFolder({
			kind: "projects",
			name: "Projetos",
			parent: await getRootFolder(),
		});
		folder = await driveApi.createFolder({ name, marks, parent });
		addRecent({ marks, file: folder });
	}
	const parent = folder.id;

	const sent = (
		await driveApi.find({ marks: { [KIND]: "media" }, parent: folder.id })
	).filter(({ id }) => !trashed.has(id));
	const lost = records.filter(({ file }) => !file);
	// The copy on the Drive may be the only one left of these
	const onlyThere = lost.flatMap(({ metadata }) => {
		const there = sent.find(
			({ appProperties }) => appProperties?.mediaId === metadata.id,
		);
		return there ? { ...metadata, size: Number(there.size) } : [];
	});
	const missing = media.filter(
		({ metadata, file }) =>
			![
				...sent,
				getRecent({ marks: getMediaMarks({ mediaId: metadata.id }), parent }),
			].some(
				(there) =>
					there?.appProperties?.mediaId === metadata.id &&
					Number(there.size) === file.size,
			),
	);
	const json = new Blob(
		[
			JSON.stringify(
				buildPackage({
					project,
					media: [
						...media.map(({ metadata, file }) => ({
							...metadata,
							size: file.size,
						})),
						...onlyThere,
					],
				}),
			),
		],
		{ type: "application/json" },
	);
	onStart({
		totalBytes: missing.reduce((sum, { file }) => sum + file.size, json.size),
	});

	for (const { metadata, file } of missing) {
		const marks = getMediaMarks({ mediaId: metadata.id });
		const uploaded = await driveApi.upload({
			metadata: {
				name: metadata.name,
				parents: [parent],
				appProperties: marks,
			},
			blob: file,
			onProgress,
			signal,
		});
		addRecent({ marks, parent, file: uploaded });
	}
	// Another computer may have saved it while the videos were on their way
	if (
		data &&
		(await driveApi.get({ id: data.id })).md5Checksum !== data.md5Checksum
	) {
		throw new Error("conflict");
	}
	// Last, so that the copy there is whole at every moment
	const saved = await driveApi.upload({
		id: data?.id,
		metadata: data
			? { name: DATA_NAME }
			: {
					name: DATA_NAME,
					parents: [folder.id],
					appProperties: dataMarks,
				},
		blob: json,
		onProgress,
		signal,
	});
	remember({ projectId, file: saved });
	if (!data) addRecent({ marks: dataMarks, parent: folder.id, file: saved });

	// The project is safe by now, and this is only to keep the Drive tidy
	try {
		if (folder.name !== name) await driveApi.rename({ id: folder.id, name });
		const used = new Set(records.map(({ metadata }) => metadata.id));
		const text = JSON.stringify(project);
		for (const { id, appProperties } of sent) {
			const mediaId = appProperties?.mediaId;
			// A clip may still want what this computer has lost every trace of
			if (!mediaId || used.has(mediaId) || text.includes(mediaId)) continue;
			await driveApi.moveToTrash({ id });
			trashed.add(id);
			recent.delete(getRecentKey({ marks: getMediaMarks({ mediaId }), parent }));
		}
	} catch (error) {
		console.warn("Could not tidy up the project on the Drive:", error);
	}
	return lost
		.filter(({ metadata }) => !onlyThere.some(({ id }) => id === metadata.id))
		.map(({ metadata }) => metadata.name);
}

/**
 * Brings a project from the Drive. With `asCopy` the one on this computer
 * stays as it is. Nothing on this computer changes before everything is here.
 */
export async function openProjectFromDrive({
	driveProject,
	asCopy,
	isOpen,
	...transfer
}: Transfer & {
	driveProject: DriveProject;
	asCopy: boolean;
	/** If the editor has the project of this computer open. */
	isOpen: () => boolean;
}): Promise<string> {
	const projectId = asCopy ? generateUUID() : driveProject.projectId;
	// The editor would save what it has open over what comes
	const checkClosed = () => {
		if (!asCopy && isOpen()) throw new Error("open");
	};
	checkClosed();
	await replaceProject({
		projectId,
		run: () =>
			trackNewProject({
				projectId,
				run: () =>
					bringProject({
						driveProject,
						projectId,
						asCopy,
						checkClosed,
						...transfer,
					}),
			}),
	});
	return projectId;
}

async function bringProject({
	driveProject,
	projectId,
	asCopy,
	checkClosed,
	onStart,
	onProgress,
	signal,
}: Transfer & {
	driveProject: DriveProject;
	projectId: string;
	asCopy: boolean;
	checkClosed: () => void;
}): Promise<void> {
	const { data, folder } = driveProject;
	const text = await (await driveApi.download({ file: data, signal })).text();
	const { project, media } = parsePackage({
		text,
		currentVersion: CURRENT_PROJECT_VERSION,
	});
	const sent = await driveApi.find({
		marks: { [KIND]: "media" },
		parent: folder.id,
	});
	if (project.metadata.id !== driveProject.projectId) throw new Error("broken");
	const before = await storageService.readMediaRecords({ projectId });
	const needed = media
		// A file never changes after it was imported
		.filter(
			({ id }) => !before.some(({ metadata, file }) => file && metadata.id === id),
		)
		.map((metadata) => {
			const file = sent.find(
				({ appProperties, size }) =>
					appProperties?.mediaId === metadata.id &&
					Number(size) === metadata.size,
			);
			if (!file) throw new Error("broken");
			return { metadata, file };
		});

	const totalBytes = needed.reduce((sum, { metadata }) => sum + metadata.size, 0);
	const { canStore } = await storageService.canStoreFile({ size: totalBytes });
	if (!canStore) throw new Error("space");
	onStart({ totalBytes });

	const added: string[] = [];
	try {
		for (const { metadata, file } of needed) {
			const blob = await driveApi.download({ file, onProgress, signal });
			added.push(metadata.id);
			await storageService.writeMediaRecord({
				projectId,
				metadata,
				file: new File([blob], metadata.name, {
					type: blob.type,
					lastModified: metadata.lastModified,
				}),
			});
		}
		checkClosed();
		await storageService.writeProjectRecord({
			project: {
				...project,
				metadata: {
					...project.metadata,
					id: projectId,
					...(asCopy && { name: `${project.metadata.name} (do Drive)` }),
				},
			},
		});
	} catch (error) {
		for (const id of added) {
			await storageService.deleteMediaAsset({ projectId, id }).catch(() => {});
		}
		throw error;
	}
	if (asCopy) return;

	remember({ projectId, file: data });
	const used = new Set(media.map(({ id }) => id));
	for (const { metadata } of before) {
		if (used.has(metadata.id)) continue;
		await storageService
			.deleteMediaAsset({ projectId, id: metadata.id })
			.catch(() => {});
	}
}

/** Of each one only the newest file, in case two computers sent it at once. */
export async function listDriveTransitions(): Promise<DriveTransition[]> {
	const files = await driveApi.find({ marks: { [KIND]: "transition" } });
	const newest = new Map<string, DriveTransition>();
	for (const file of files) {
		const id = file.appProperties?.transitionId;
		const updatedAt = Number(file.appProperties?.updatedAt) || 0;
		if (!id || updatedAt < (newest.get(id)?.updatedAt ?? 0)) continue;
		const name = file.name.replace(/\.json$/, "");
		const overlayId = file.appProperties?.overlayId;
		newest.set(id, { id, name, updatedAt, overlayId, file });
	}
	return [...newest.values()];
}

export async function saveTransitionsToDrive({
	transitions,
	onStart,
	onProgress,
	signal,
}: Transfer & { transitions: MyTransition[] }): Promise<void> {
	const [sent, sentOverlays] = await Promise.all([
		listDriveTransitions(),
		driveApi.find({ marks: { [KIND]: OVERLAY_KIND } }),
	]);
	const overlays = new Map<string, File>();
	for (const { recipe } of transitions) {
		const fileId = recipe.overlay?.fileId;
		if (!fileId || overlays.has(fileId)) continue;
		if (sentOverlays.some((file) => file.appProperties?.overlayId === fileId)) {
			continue;
		}
		const file = await getLibraryFile({ fileId });
		if (!file) throw new Error("no-overlay");
		overlays.set(fileId, file);
	}
	const files = transitions.map(({ id, updatedAt, recipe }) => ({
		id,
		overlayId: recipe.overlay?.fileId,
		metadata: {
			name: `${recipe.name}.json`,
			appProperties: {
				[KIND]: "transition",
				transitionId: id,
				updatedAt: String(updatedAt),
				// Without a value, the mark of an older file goes away
				overlayId: recipe.overlay?.fileId ?? null,
			},
		},
		blob: new Blob([JSON.stringify(buildTransitionFile({ recipe }))], {
			type: "application/json",
		}),
	}));
	onStart({
		totalBytes: [...files.map(({ blob }) => blob), ...overlays.values()].reduce(
			(sum, { size }) => sum + size,
			0,
		),
	});
	const parent = await getFolder({
		kind: "transitions",
		name: "Transições",
		parent: await getRootFolder(),
	});
	// First what the transitions need, so that each one there is whole
	for (const [overlayId, file] of overlays) {
		await driveApi.upload({
			metadata: {
				name: file.name,
				parents: [parent],
				appProperties: { [KIND]: OVERLAY_KIND, overlayId },
			},
			blob: file,
			onProgress,
			signal,
		});
	}
	for (const { id, metadata, blob } of files) {
		const existing = sent.find((transition) => transition.id === id);
		await driveApi.upload({
			id: existing?.file.id,
			metadata: existing ? metadata : { ...metadata, parents: [parent] },
			blob,
			onProgress,
			signal,
		});
	}

	// Of the files that were there, those that these replaced. The transitions
	// are safe by now, and this is only to keep the Drive tidy
	try {
		const used = new Set([
			...files.map(({ overlayId }) => overlayId),
			...sent
				.filter((other) => !files.some(({ id }) => id === other.id))
				.map(({ overlayId }) => overlayId),
		]);
		const replaced = sent
			.map(({ overlayId }) => overlayId)
			.filter((overlayId) => overlayId && !used.has(overlayId));
		for (const { id, appProperties } of sentOverlays) {
			if (replaced.includes(appProperties?.overlayId)) {
				await driveApi.moveToTrash({ id });
			}
		}
	} catch (error) {
		console.warn("Could not tidy up the transitions on the Drive:", error);
	}
}

/** Brings a transition, in place of the one with the same id if there is one. */
export async function downloadTransition({
	transition: { id, updatedAt, file },
	onStart,
	onProgress,
	signal,
}: Transfer & { transition: DriveTransition }): Promise<void> {
	const text = await (await driveApi.download({ file, signal })).text();
	const recipe = parseTransitionFile({ text });
	if (recipe.id !== id) throw new Error("broken");
	const overlay = recipe.overlay;
	if (overlay && !(await getLibraryFile({ fileId: overlay.fileId }))) {
		const [there] = await driveApi.find({
			marks: { [KIND]: OVERLAY_KIND, overlayId: overlay.fileId },
		});
		if (!there || Number(there.size) > MAX_OVERLAY_BYTES) {
			throw new Error("broken");
		}
		onStart({ totalBytes: Number(there.size) });
		const blob = await driveApi.download({ file: there, onProgress, signal });
		// The name of the file comes from what is in it
		if ((await getFileId({ file: blob })) !== overlay.fileId) {
			throw new Error("broken");
		}
		await saveLibraryFile({
			fileId: overlay.fileId,
			file: new File([blob], overlay.name, { type: blob.type }),
		});
	}
	await saveMyTransition({ recipe, updatedAt });
}

/** Sends an exported video to the folder of the app. */
export async function saveVideoToDrive({
	blob,
	name,
	...transfer
}: {
	blob: Blob;
	name: string;
	onProgress: OnProgress;
	signal: AbortSignal;
}): Promise<void> {
	const parent = await getRootFolder();
	await driveApi.upload({
		metadata: { name, parents: [parent], appProperties: { [KIND]: "video" } },
		blob,
		...transfer,
	});
}
