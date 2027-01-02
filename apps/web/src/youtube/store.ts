import { toast } from "sonner";
import { create } from "zustand";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { EditorCore } from "@/core";
import { addFileToProject } from "@/media/tools/store";
import { storageService } from "@/services/storage/service";
import {
	getYoutubeErrorCode,
	getYoutubeErrorText,
	youtubeApi,
	type YoutubeChoice,
	type YoutubeVideo,
} from "./api";
import { joinTracks } from "./join-tracks";

/** Joining is quick next to downloading, so it gets the end of the bar. */
const DOWNLOAD_SHARE = 0.9;

export type YoutubeTask =
	| "installing"
	| "searching"
	| "downloading"
	| "joining"
	| null;

interface YoutubeState {
	/** Null until it is known whether the tools are installed. */
	isReady: boolean | null;
	link: string;
	video: YoutubeVideo | null;
	task: YoutubeTask;
	bytes: number;
	/** 0 to 1, or null while the size is unknown. */
	progress: number | null;
	error: string | null;
	setLink: (link: string) => void;
	checkTools: () => Promise<void>;
	installTools: () => Promise<void>;
	search: () => Promise<void>;
	download: (choice: YoutubeChoice) => Promise<void>;
	cancel: () => void;
}

function getProjectId(): string | undefined {
	return EditorCore.getInstance().project.getActiveOrNull()?.metadata.id;
}

export function getFileName({
	title,
	isAudio,
}: {
	title: string;
	isAudio: boolean;
}): string {
	const name = title.replace(/[\\/:*?"<>|\s]+/g, " ").trim();
	return `${name || "YouTube"}${isAudio ? ".m4a" : ".mp4"}`;
}

/** Outlives the tab, so a download goes on while another one is open. */
export const useYoutubeStore = create<YoutubeState>()((set, get) => {
	const run = async (
		task: Exclude<YoutubeTask, null>,
		work: () => Promise<void>,
	) => {
		if (get().task) return;
		set({ task, error: null, bytes: 0, progress: null });
		try {
			await work();
		} catch (error) {
			const code = getYoutubeErrorCode({ error });
			if (code === "cancelled") return;
			if (code !== "link") console.warn("YouTube:", code);
			set({ error: getYoutubeErrorText({ code }) });
		} finally {
			set({ task: null });
		}
	};

	const install = async () => {
		const hasChanged = await youtubeApi.install({
			onBytes: (bytes) => set({ bytes }),
		});
		set({ isReady: true });
		return hasChanged;
	};

	/** Gets the tools when they are missing, or too old for what YouTube changed. */
	const findVideo = async ({ link }: { link: string }) => {
		try {
			return await youtubeApi.getInfo({ link });
		} catch (error) {
			const code = getYoutubeErrorCode({ error });
			const isMissing = code === "tools";
			if (!isMissing && !code.startsWith("failed")) throw error;
			set({ task: "installing", bytes: 0, ...(isMissing && { isReady: false }) });
			const hasChanged = await install().catch((installError) => {
				throw isMissing ? installError : error;
			});
			if (!isMissing && !hasChanged) throw error;
			set({ task: "searching" });
			return await youtubeApi.getInfo({ link });
		}
	};

	return {
		isReady: null,
		link: "",
		video: null,
		task: null,
		bytes: 0,
		progress: null,
		error: null,
		setLink: (link) => set({ link, error: null }),
		checkTools: async () => {
			set({ isReady: await youtubeApi.isReady().catch(() => false) });
		},
		installTools: () =>
			run("installing", async () => {
				const hasChanged = await install();
				toast.success(
					hasChanged
						? "Ferramentas atualizadas"
						: "As ferramentas já estão na versão mais nova",
				);
			}),
		search: () =>
			run("searching", async () => {
				set({ video: null });
				set({ video: await findVideo({ link: get().link }) });
			}),
		download: (choice) =>
			run("downloading", async () => {
				const { video } = get();
				const projectId = getProjectId();
				if (!video || !projectId) return;
				if (choice.size) {
					const { canStore } = await storageService.canStoreFile({
						size: choice.size,
					});
					if (!canStore) throw new Error("space");
				}
				const isAudio = choice.height === 0;
				try {
					const files = await youtubeApi.download({
						id: video.id,
						formats: choice.formats,
						onBytes: (bytes) =>
							set({
								bytes,
								progress: choice.size
									? Math.min(1, bytes / choice.size) * DOWNLOAD_SHARE
									: null,
							}),
					});
					set({ task: "joining", progress: DOWNLOAD_SHARE });
					const [first, second] = await Promise.all(files.map(youtubeApi.read));
					const isWhole = !isAudio && !second;
					const joined = isWhole
						? first
						: await joinTracks({
								...(isAudio ? { audio: first } : { video: first, audio: second }),
								seconds: video.seconds,
								onProgress: (progress) =>
									set({
										progress:
											DOWNLOAD_SHARE + progress * (1 - DOWNLOAD_SHARE),
									}),
							});
					if (getProjectId() !== projectId) throw new Error("project");
					const asset = await addFileToProject({
						editor: EditorCore.getInstance(),
						file: new File(
							[joined],
							getFileName({ title: video.title, isAudio }),
							{ type: isAudio ? "audio/mp4" : "video/mp4" },
						),
					});
					toast.success("Download pronto", {
						description: `${asset.name} foi para os seus arquivos`,
						action: {
							label: "Ver",
							onClick: () =>
								useAssetsPanelStore.getState().requestRevealMedia(asset.id),
						},
					});
				} finally {
					await youtubeApi.clear().catch(() => {});
				}
			}),
		cancel: () => {
			void youtubeApi.cancel();
		},
	};
});
