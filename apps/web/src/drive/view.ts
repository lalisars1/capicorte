import type { TProjectMetadata } from "@/project/types";
import type { DriveProject } from "./sync";

export interface ProjectRow {
	id: string;
	name: string;
	thumbnail?: string;
	isHere: boolean;
	onDrive: DriveProject | null;
}

/** Each project once, whether it is here, on the Drive or both. */
export function buildProjectRows({
	local,
	onDrive,
}: {
	local: TProjectMetadata[];
	onDrive: DriveProject[];
}): ProjectRow[] {
	const rows = local.map(({ id, name, thumbnail, updatedAt }) => ({
		id,
		name,
		thumbnail,
		isHere: true,
		onDrive: onDrive.find(({ projectId }) => projectId === id) ?? null,
		time: updatedAt.getTime(),
	}));
	const others = onDrive
		.filter(({ projectId }) => !local.some(({ id }) => id === projectId))
		.map((project) => ({
			id: project.projectId,
			name: project.name,
			thumbnail: undefined,
			isHere: false,
			onDrive: project,
			time: project.savedAt?.getTime() ?? 0,
		}));
	return [...rows, ...others]
		.sort((a, b) => b.time - a.time)
		.map(({ time: _, ...row }) => row);
}

/** Enough to tell the account apart, without showing it on a recorded screen. */
export function maskEmail({ email }: { email: string }): string {
	const at = email.lastIndexOf("@");
	if (at < 1) return "";
	return `${email.slice(0, Math.min(3, Math.ceil(at / 3)))}•••••${email.slice(at)}`;
}

const UNITS = ["KB", "MB", "GB", "TB"];

/** "4,8 TB", with the unit that keeps the number short. */
export function formatBytes({ bytes }: { bytes: number }): string {
	let value = bytes / 1024;
	let unit = 0;
	while (value >= 1000 && unit < UNITS.length - 1) {
		value /= 1024;
		unit++;
	}
	const text = value.toLocaleString("pt-BR", {
		maximumFractionDigits: value < 100 ? 1 : 0,
	});
	return `${text} ${UNITS[unit]}`;
}
