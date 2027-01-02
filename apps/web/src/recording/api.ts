/** What the desktop app does to record, see src-tauri/src/recording.rs. */

export interface Microphone {
	id: string;
	name: string;
	isDefault: boolean;
}

export type RecordingEvent =
	| { kind: "level"; seconds: number; level: number }
	/** It stopped by itself, such as when the microphone is unplugged. */
	| { kind: "ended"; code: string };

function getCore() {
	const core = window.__TAURI__?.core;
	if (!core) throw new Error("failed: not in the desktop app");
	return core;
}

export const recordingApi = {
	getMicrophones: () => getCore().invoke<Microphone[]>("recording_devices"),
	/** Resolves once the microphone is on. Null is the one of the system. */
	start: ({
		id,
		onEvent,
	}: {
		id: string | null;
		onEvent: (event: RecordingEvent) => void;
	}) => {
		const channel = new (getCore().Channel)<RecordingEvent>();
		channel.onmessage = onEvent;
		return getCore().invoke<void>("recording_start", { id, channel });
	},
	stop: () =>
		getCore().invoke<{ size: number; seconds: number }>("recording_stop"),
	discard: () => getCore().invoke<void>("recording_discard"),
	read: async ({ size }: { size: number }): Promise<Blob> => {
		const parts: Blob[] = [];
		for (let offset = 0; offset < size; ) {
			const bytes = await getCore().invoke<ArrayBuffer>("recording_read", {
				offset,
			});
			if (bytes.byteLength === 0) throw new Error("failed: file cut short");
			parts.push(new Blob([bytes]));
			offset += bytes.byteLength;
		}
		return new Blob(parts);
	},
};

const ERROR_TEXTS: Record<string, string> = {
	denied:
		"O Windows bloqueou o microfone. Libere em Configurações > Privacidade e segurança > Microfone.",
	busy: "O microfone está sendo usado por outro programa.",
	missing: "O microfone foi desconectado ou não foi encontrado.",
	asleep:
		"O microfone não respondeu. Se ele for sem fio, veja se está ligado e tente de novo.",
	space: "Falta espaço no disco para gravar.",
	long: "A gravação chegou ao tamanho máximo.",
	empty: "O microfone não enviou nenhum som. Tente de novo.",
};

export function getRecordingErrorText({ error }: { error: unknown }): string {
	const code = error instanceof Error ? error.message : String(error);
	const text = ERROR_TEXTS[code];
	if (!text) console.warn("Recording:", code);
	return text ?? "Algo deu errado com o microfone. Tente de novo.";
}
