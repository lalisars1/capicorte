/** What the desktop app can do with YouTube, see src-tauri/src/youtube.rs. */

export interface YoutubeChoice {
	/** Lines of the picture, 0 for sound only. */
	height: number;
	fps: number;
	size: number | null;
	formats: string[];
}

export interface YoutubeVideo {
	id: string;
	title: string;
	channel: string;
	seconds: number;
	thumbnail: string;
	/** Best picture first. */
	videos: YoutubeChoice[];
	audio: YoutubeChoice | null;
}

type OnBytes = (bytes: number) => void;

function getCore() {
	const core = window.__TAURI__?.core;
	if (!core) throw new Error("failed: not in the desktop app");
	return core;
}

function createChannel({ onBytes }: { onBytes: OnBytes }) {
	const channel = new (getCore().Channel)<number>();
	channel.onmessage = onBytes;
	return channel;
}

export const youtubeApi = {
	isReady: () => getCore().invoke<boolean>("youtube_ready"),
	/** Resolves to whether there was anything new to install. */
	install: ({ onBytes }: { onBytes: OnBytes }) =>
		getCore().invoke<boolean>("youtube_install", {
			onProgress: createChannel({ onBytes }),
		}),
	getInfo: ({ link }: { link: string }) =>
		getCore().invoke<YoutubeVideo>("youtube_info", { link }),
	download: ({
		id,
		formats,
		onBytes,
	}: {
		id: string;
		formats: string[];
		onBytes: OnBytes;
	}) =>
		getCore().invoke<{ name: string; size: number }[]>("youtube_download", {
			id,
			formats,
			onProgress: createChannel({ onBytes }),
		}),
	cancel: () => getCore().invoke<void>("youtube_cancel"),
	clear: () => getCore().invoke<void>("youtube_clear"),
	/** In parts, so that the browser can keep a long video on the disk. */
	read: async ({
		name,
		size,
	}: {
		name: string;
		size: number;
	}): Promise<Blob> => {
		const parts: Blob[] = [];
		for (let offset = 0; offset < size; ) {
			const bytes = await getCore().invoke<ArrayBuffer>("youtube_read", {
				name,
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
	link: "Este link não é de um vídeo do YouTube. Copie o endereço da página do vídeo.",
	private: "Este vídeo é privado.",
	age: "Este vídeo tem restrição de idade e não pode ser baixado aqui.",
	paid: "Este vídeo é pago ou só para membros do canal.",
	country: "Este vídeo não está disponível no seu país.",
	live: "Transmissões ao vivo só podem ser baixadas depois que terminam.",
	unavailable: "Este vídeo não existe mais ou não está disponível.",
	blocked:
		"O YouTube recusou o pedido por enquanto. Espere um pouco e tente de novo.",
	network: "Não foi possível conectar. Veja se a internet está funcionando.",
	space: "Falta espaço no disco para baixar este vídeo.",
	formats: "O YouTube não ofereceu nenhum formato que o app consiga abrir.",
	checksum:
		"O arquivo baixado não confere com o original e foi descartado. Tente de novo.",
	busy: "Já há um download em andamento.",
	tools: "Faltam programas para baixar vídeos. Busque o vídeo de novo.",
	project: "O projeto foi fechado antes de o download terminar.",
};

export function getYoutubeErrorCode({ error }: { error: unknown }): string {
	return error instanceof Error ? error.message : String(error);
}

export function getYoutubeErrorText({ code }: { code: string }): string {
	return (
		ERROR_TEXTS[code] ??
		"Algo deu errado. O YouTube muda com frequência: atualize as ferramentas abaixo e tente de novo."
	);
}
