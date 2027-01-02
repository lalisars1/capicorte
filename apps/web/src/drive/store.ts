import { toast } from "sonner";
import { create } from "zustand";
import {
	DriveCancelled,
	driveApi,
	getDriveErrorCode,
	getDriveErrorText,
} from "./api";
import {
	type DriveProject,
	forgetRecentFiles,
	listDriveProjects,
	listDriveTransitions,
	saveVideoToDrive,
} from "./sync";
import type { DriveTransition } from "./transitions";

interface DriveJob {
	text: string;
	/** 0 to 1, or null before it is known. */
	progress: number | null;
}

interface DriveState {
	/** Null until it was asked for. */
	status: { isAvailable: boolean; isConnected: boolean } | null;
	isConnecting: boolean;
	account: {
		email: string;
		space: { totalBytes: number; usedBytes: number } | null;
	} | null;
	/** Null while they are read. */
	projects: DriveProject[] | null;
	transitions: DriveTransition[] | null;
	job: DriveJob | null;
	/** How many exported videos are on their way. */
	videoCount: number;
}

export const useDriveStore = create<DriveState>()(() => ({
	status: null,
	isConnecting: false,
	account: null,
	projects: null,
	transitions: null,
	job: null,
	videoCount: 0,
}));

let jobController: AbortController | null = null;

function showError({ error }: { error: unknown }) {
	if (error instanceof DriveCancelled) return;
	const code = getDriveErrorCode({ error });
	if (code === "cancelled") return;
	console.warn("Google Drive:", error);
	toast.error(getDriveErrorText({ error }));
	if (code === "signed-out") void refreshDrive();
}

/** Without asking Google for anything. */
export async function refreshDrive(): Promise<void> {
	try {
		const status = await driveApi.getStatus();
		useDriveStore.setState({
			status,
			...(!status.isConnected && {
				account: null,
				projects: null,
				transitions: null,
			}),
		});
	} catch (error) {
		console.warn("Could not read the state of Google Drive:", error);
	}
}

export async function loadDrive(): Promise<void> {
	await refreshDrive();
	if (!useDriveStore.getState().status?.isConnected) return;
	try {
		const [account, projects, transitions] = await Promise.all([
			driveApi.getAccount(),
			listDriveProjects(),
			listDriveTransitions(),
		]);
		useDriveStore.setState({ account, projects, transitions });
	} catch (error) {
		showError({ error });
	}
}

export async function connectDrive(): Promise<void> {
	useDriveStore.setState({ isConnecting: true });
	try {
		await driveApi.connect();
		forgetRecentFiles();
		toast.success("Google Drive conectado");
	} catch (error) {
		showError({ error });
	}
	useDriveStore.setState({ isConnecting: false });
	await loadDrive();
}

export async function disconnectDrive(): Promise<void> {
	await driveApi.disconnect().catch(() => {});
	await refreshDrive();
	toast.success("Google Drive desconectado", {
		description:
			"Seus arquivos continuam no Drive. Em outros computadores, pode ser preciso conectar de novo.",
	});
}

export function cancelDriveJob(): void {
	if (!jobController) return;
	jobController.abort();
	// The part that is on its way ends first
	useDriveStore.setState({ job: { text: "Cancelando...", progress: null } });
}

/** One project at a time. Resolves to null if it did not work. */
export async function runDriveJob<T>({
	text,
	run,
	onConflict,
}: {
	text: string;
	run: (args: {
		onStart: (args: { totalBytes: number }) => void;
		onProgress: (bytes: number) => void;
		signal: AbortSignal;
	}) => Promise<T>;
	onConflict?: () => void;
}): Promise<{ value: T } | null> {
	if (useDriveStore.getState().job) return null;
	const controller = new AbortController();
	jobController = controller;
	let done = 0;
	let total = 0;
	useDriveStore.setState({ job: { text, progress: null } });
	try {
		const value = await run({
			onStart: ({ totalBytes }) => {
				total = totalBytes;
				if (controller.signal.aborted) return;
				useDriveStore.setState({ job: { text, progress: 0 } });
			},
			onProgress: (bytes) => {
				done += bytes;
				if (controller.signal.aborted) return;
				const progress = total > 0 ? Math.min(1, done / total) : null;
				useDriveStore.setState({ job: { text, progress } });
			},
			signal: controller.signal,
		});
		return { value };
	} catch (error) {
		if (onConflict && getDriveErrorCode({ error }) === "conflict") onConflict();
		else showError({ error });
		return null;
	} finally {
		jobController = null;
		useDriveStore.setState({ job: null });
	}
}

/** Sends an exported video while the user goes on. */
export async function sendVideo({
	blob,
	name,
}: {
	blob: Blob;
	name: string;
}): Promise<void> {
	const controller = new AbortController();
	const id = `drive-video-${Date.now()}`;
	let done = 0;
	const show = () =>
		toast.loading("Enviando para o Google Drive...", {
			id,
			description: `${name}: ${Math.round((done / Math.max(1, blob.size)) * 100)}%`,
			duration: Number.POSITIVE_INFINITY,
			action: { label: "Cancelar", onClick: () => controller.abort() },
		});
	show();
	const addToCount = (change: number) =>
		useDriveStore.setState(({ videoCount }) => ({
			videoCount: videoCount + change,
		}));
	addToCount(1);
	try {
		await saveVideoToDrive({
			blob,
			name,
			signal: controller.signal,
			onProgress: (bytes) => {
				done += bytes;
				if (!controller.signal.aborted) show();
			},
		});
		toast.success("Vídeo no Google Drive", {
			id,
			description: `${name} está na pasta Capicorte`,
			duration: 8000,
			action: undefined,
		});
	} catch (error) {
		toast.dismiss(id);
		if (error instanceof DriveCancelled) return;
		console.warn("Could not send a video to Google Drive:", error);
		toast.error(getDriveErrorText({ error }), {
			description: `${name} continua salvo no computador`,
			duration: 20_000,
			action: {
				label: "Tentar de novo",
				onClick: () => void sendVideo({ blob, name }),
			},
		});
		if (getDriveErrorCode({ error }) === "signed-out") void refreshDrive();
	} finally {
		addToCount(-1);
	}
}
