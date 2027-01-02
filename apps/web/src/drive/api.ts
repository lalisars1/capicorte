export interface DriveFile {
	id: string;
	name: string;
	/** In bytes, as text. Folders have none. */
	size?: string;
	md5Checksum?: string;
	modifiedTime?: string;
	parents?: string[];
	appProperties?: Record<string, string>;
}

export type OnProgress = (bytes: number) => void;

/** Google wants whole multiples of 256 KB. */
const CHUNK_BYTES = 4 * 1024 * 1024;
const FOLDER_TYPE = "application/vnd.google-apps.folder";
const FIELDS = "id,name,size,md5Checksum,modifiedTime,parents,appProperties";

export class DriveCancelled extends Error {}

function getCore() {
	const core = window.__TAURI__?.core;
	if (!core) throw new Error("failed: not in the desktop app");
	return core;
}

function stopIfCancelled({ signal }: { signal?: AbortSignal }) {
	if (signal?.aborted) throw new DriveCancelled();
}

const call = <T>(args: {
	method: "GET" | "POST" | "PATCH";
	path: string;
	query: Record<string, string>;
	body?: Record<string, unknown>;
}) => getCore().invoke<T>("drive_call", args);

export const driveApi = {
	getStatus: () =>
		getCore().invoke<{ isAvailable: boolean; isConnected: boolean }>(
			"drive_status",
		),
	connect: () => getCore().invoke<void>("drive_connect"),
	cancelConnect: () => getCore().invoke<void>("drive_cancel_connect"),
	disconnect: () => getCore().invoke<void>("drive_disconnect"),

	getAccount: async () => {
		const about = await call<{
			user?: { emailAddress?: string };
			storageQuota?: { limit?: string; usage?: string };
		}>({
			method: "GET",
			path: "about",
			query: { fields: "user(emailAddress),storageQuota(limit,usage)" },
		});
		const { limit, usage } = about.storageQuota ?? {};
		return {
			email: about.user?.emailAddress ?? "",
			// Some accounts have no limit
			space: limit
				? { totalBytes: Number(limit), usedBytes: Number(usage ?? 0) }
				: null,
		};
	},

	/** Finds files by the marks that the app gave them. */
	find: async ({
		marks,
		parent,
	}: {
		marks: Record<string, string>;
		parent?: string;
	}): Promise<DriveFile[]> => {
		const conditions = [
			"trashed = false",
			...Object.entries(marks).map(
				([key, value]) =>
					`appProperties has { key='${key}' and value='${value.replace(/['\\]/g, "\\$&")}' }`,
			),
			...(parent ? [`'${parent}' in parents`] : []),
		];
		const files: DriveFile[] = [];
		let pageToken: string | undefined;
		do {
			const page: { files?: DriveFile[]; nextPageToken?: string } = await call({
				method: "GET",
				path: "files",
				query: {
					q: conditions.join(" and "),
					fields: `nextPageToken,files(${FIELDS})`,
					orderBy: "modifiedTime desc",
					pageSize: "1000",
					...(pageToken && { pageToken }),
				},
			});
			files.push(...(page.files ?? []));
			pageToken = page.nextPageToken;
		} while (pageToken);
		return files;
	},

	/** What a search says may be some seconds old, and this is not. */
	get: ({ id }: { id: string }) =>
		call<DriveFile>({
			method: "GET",
			path: `files/${id}`,
			query: { fields: FIELDS },
		}),

	createFolder: ({
		name,
		marks,
		parent,
	}: {
		name: string;
		marks: Record<string, string>;
		parent?: string;
	}) =>
		call<DriveFile>({
			method: "POST",
			path: "files",
			query: { fields: FIELDS },
			body: {
				name,
				mimeType: FOLDER_TYPE,
				appProperties: marks,
				...(parent && { parents: [parent] }),
			},
		}),

	rename: ({ id, name }: { id: string; name: string }) =>
		call<DriveFile>({
			method: "PATCH",
			path: `files/${id}`,
			query: { fields: FIELDS },
			body: { name },
		}),

	/** It can be taken back from there for 30 days. */
	moveToTrash: ({ id }: { id: string }) =>
		call<DriveFile>({
			method: "PATCH",
			path: `files/${id}`,
			query: { fields: "id" },
			body: { trashed: true },
		}),

	/** Sends a file, new or in the place of the one with `id`. */
	upload: async ({
		id,
		metadata,
		blob,
		onProgress,
		signal,
	}: {
		id?: string;
		metadata: Record<string, unknown>;
		blob: Blob;
		onProgress?: OnProgress;
		signal?: AbortSignal;
	}): Promise<DriveFile> => {
		stopIfCancelled({ signal });
		const upload = await getCore().invoke<number>("drive_upload_start", {
			id,
			metadata,
			mime: blob.type || "application/octet-stream",
			size: blob.size,
		});
		try {
			let offset = 0;
			do {
				stopIfCancelled({ signal });
				const part = await blob
					.slice(offset, offset + CHUNK_BYTES)
					.arrayBuffer();
				const file = await getCore().invoke<DriveFile | null>(
					"drive_upload_write",
					new Uint8Array(part),
					{ headers: { upload: String(upload) } },
				);
				offset += part.byteLength;
				onProgress?.(part.byteLength);
				if (file) return file;
			} while (offset < blob.size);
		} catch (error) {
			void getCore()
				.invoke("drive_upload_cancel", { upload })
				.catch(() => {});
			throw error;
		}
		throw new Error("failed: the file did not end");
	},

	/** In parts, so that the browser can keep a long video on the disk. */
	download: async ({
		file,
		onProgress,
		signal,
	}: {
		file: DriveFile;
		onProgress?: OnProgress;
		signal?: AbortSignal;
	}): Promise<Blob> => {
		const size = Number(file.size ?? 0);
		const parts: Blob[] = [];
		for (let offset = 0; offset < size; ) {
			stopIfCancelled({ signal });
			const bytes = await getCore().invoke<ArrayBuffer>("drive_read", {
				id: file.id,
				offset,
				length: Math.min(CHUNK_BYTES, size - offset),
			});
			if (bytes.byteLength === 0) throw new Error("failed: file cut short");
			parts.push(new Blob([bytes]));
			offset += bytes.byteLength;
			onProgress?.(bytes.byteLength);
		}
		return new Blob(parts);
	},
};

const ERROR_TEXTS: Record<string, string> = {
	network: "Não foi possível falar com o Google. Veja se a internet funciona.",
	"signed-out": "A conexão com o Google Drive acabou. Conecte de novo.",
	full: "Não há espaço no seu Google Drive.",
	denied: "O Google Drive não foi autorizado.",
	missing: "O arquivo não está mais no Google Drive.",
	busy: "A conexão já está aberta no navegador.",
	newer:
		"Esta cópia foi salva por uma versão mais nova do Capicorte. Atualize o app para abrir.",
	broken: "Esta cópia no Google Drive está incompleta.",
	"no-overlay":
		"A imagem ou o vídeo de uma transição não está neste computador. Edite a transição e escolha o arquivo de novo.",
	space: "Não há espaço neste computador.",
	open: "Este projeto está aberto. Saia dele e tente de novo.",
};

/** The codes come from drive.rs, or from sync.ts. */
export function getDriveErrorCode({ error }: { error: unknown }): string {
	return error instanceof Error ? error.message : String(error);
}

export function getDriveErrorText({ error }: { error: unknown }): string {
	return (
		ERROR_TEXTS[getDriveErrorCode({ error })] ??
		"Algo deu errado com o Google Drive. Tente de novo."
	);
}
