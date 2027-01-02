import type {
	MediaAssetData,
	SerializedProject,
} from "@/services/storage/types";

const FORMAT = 1;

/** What is in the "projeto.json" of each project on the Drive. */
export interface ProjectPackage {
	format: typeof FORMAT;
	project: SerializedProject;
	media: MediaAssetData[];
}

export function buildPackage({
	project,
	media,
}: {
	project: SerializedProject;
	media: MediaAssetData[];
}): ProjectPackage {
	return { format: FORMAT, project, media };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null;

const isMedia = (value: unknown): boolean =>
	isRecord(value) &&
	// Becomes the name of a file
	typeof value.id === "string" &&
	/^[\w-]+$/.test(value.id) &&
	typeof value.name === "string" &&
	typeof value.size === "number" &&
	(value.type === "image" || value.type === "video" || value.type === "audio");

/** Throws "broken" or "newer" for what this version cannot open. */
export function parsePackage({
	text,
	currentVersion,
}: {
	text: string;
	currentVersion: number;
}): ProjectPackage {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error("broken");
	}
	if (!isRecord(data) || typeof data.format !== "number") {
		throw new Error("broken");
	}
	if (data.format > FORMAT) throw new Error("newer");
	const { project, media } = data;
	if (
		!isRecord(project) ||
		!isRecord(project.metadata) ||
		typeof project.metadata.id !== "string" ||
		typeof project.metadata.name !== "string" ||
		typeof project.version !== "number" ||
		!Array.isArray(project.scenes) ||
		!Array.isArray(media) ||
		!media.every(isMedia)
	) {
		throw new Error("broken");
	}
	if (project.version > currentVersion) throw new Error("newer");
	return data as unknown as ProjectPackage;
}
