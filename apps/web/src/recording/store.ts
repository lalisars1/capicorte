import { toast } from "sonner";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { EditorCore } from "@/core";
import { enhanceMediaFile } from "@/media/tools/audio-files";
import { addAssetToTimeline, addFileToProject } from "@/media/tools/store";
import {
	getRecordingErrorText,
	recordingApi,
	type Microphone,
	type RecordingEvent,
} from "./api";

export const LEVEL_COUNT = 48;
const NO_LEVELS: number[] = Array(LEVEL_COUNT).fill(0);
const NOISE_REDUCTION = 0.6;

interface Take {
	original: File;
	/** Made when it is first asked for. */
	cleaned: File | null;
}

interface RecordingState {
	/** Null until the computer answers. */
	microphones: Microphone[] | null;
	/** Null follows the one chosen in the system. */
	microphoneId: string | null;
	shouldClean: boolean;
	shouldInsert: boolean;
	status: "idle" | "starting" | "recording" | "processing" | "saving";
	seconds: number;
	/** The latest ones, oldest first. */
	levels: number[];
	take: Take | null;
	/** Whether the microphone sent anything but silence. */
	hasSound: boolean;
	error: string | null;
	setMicrophone: (id: string | null) => void;
	setShouldClean: (shouldClean: boolean) => void;
	setShouldInsert: (shouldInsert: boolean) => void;
	loadMicrophones: () => Promise<void>;
	start: () => Promise<void>;
	stop: () => Promise<void>;
	discard: () => void;
	save: () => Promise<void>;
}

function getProjectId(): string | undefined {
	return EditorCore.getInstance().project.getActiveOrNull()?.metadata.id;
}

/** What will be heard and saved, or null while it is being prepared. */
export function getTakeFile({
	take,
	shouldClean,
}: Pick<RecordingState, "take" | "shouldClean">): File | null {
	if (!take) return null;
	return shouldClean ? take.cleaned : take.original;
}

/** Outlives the tab, so a recording goes on while another one is open. */
export const useRecordingStore = create<RecordingState>()(
	persist(
		(set, get) => {
			/** Tells the events of this recording from those of a previous one. */
			let session = {};

			const clean = async () => {
				const { take, shouldClean } = get();
				if (!take || take.cleaned || !shouldClean) return;
				set({ status: "processing", error: null });
				try {
					const file = await enhanceMediaFile({
						file: take.original,
						name: take.original.name,
						isVideo: false,
						options: {
							noiseReduction: NOISE_REDUCTION,
							voiceBoost: 0,
							normalize: true,
						},
					});
					const cleaned = new File([file], take.original.name, {
						type: file.type,
					});
					set({ take: { ...take, cleaned } });
				} catch (error) {
					console.warn("Recording:", error);
					set({
						shouldClean: false,
						error:
							"Não foi possível reduzir o ruído. A gravação original foi mantida.",
					});
				} finally {
					set({ status: "idle" });
				}
			};

			const finish = async () => {
				if (get().status !== "recording") return;
				session = {};
				set({ status: "processing", levels: NO_LEVELS });
				try {
					const { size, seconds } = await recordingApi.stop();
					if (seconds === 0) throw new Error("empty");
					const time = new Date().toLocaleTimeString([], { hour12: false });
					const original = new File(
						[await recordingApi.read({ size })],
						`Gravação ${time.replaceAll(":", "-")}.wav`,
						{ type: "audio/wav" },
					);
					set({ take: { original, cleaned: null }, seconds });
				} catch (error) {
					set({ error: getRecordingErrorText({ error }) });
				} finally {
					void recordingApi.discard().catch(() => {});
					set({ status: "idle" });
				}
				await clean();
			};

			return {
				microphones: null,
				microphoneId: null,
				shouldClean: true,
				shouldInsert: true,
				status: "idle",
				seconds: 0,
				levels: NO_LEVELS,
				take: null,
				hasSound: false,
				error: null,
				setMicrophone: (microphoneId) => set({ microphoneId, error: null }),
				setShouldClean: (shouldClean) => {
					set({ shouldClean });
					void clean();
				},
				setShouldInsert: (shouldInsert) => set({ shouldInsert }),
				loadMicrophones: async () => {
					try {
						const microphones = await recordingApi.getMicrophones();
						// Asked again and again, and mostly the same
						if (
							JSON.stringify(microphones) !== JSON.stringify(get().microphones)
						) {
							set({ microphones });
						}
					} catch (error) {
						if (get().microphones) return;
						set({ microphones: [], error: getRecordingErrorText({ error }) });
					}
				},
				start: async () => {
					if (get().status !== "idle" || get().take) return;
					const projectId = getProjectId();
					const current = {};
					session = current;
					set({
						status: "starting",
						error: null,
						seconds: 0,
						levels: NO_LEVELS,
						hasSound: false,
					});
					const onEvent = (event: RecordingEvent) => {
						if (session !== current) return;
						// The microphone never stays on after the project is closed
						if (getProjectId() !== projectId) {
							session = {};
							void recordingApi.discard();
							set({ status: "idle", seconds: 0, levels: NO_LEVELS });
							return;
						}
						if (event.kind === "level") {
							set({
								seconds: event.seconds,
								levels: [...get().levels.slice(1), event.level],
								hasSound: get().hasSound || event.level > 0,
							});
							return;
						}
						set({ error: getRecordingErrorText({ error: event.code }) });
						// Can come before the page knows that it started
						void started.then(finish, () => {});
					};
					const { microphoneId, microphones } = get();
					// One that is not plugged in now is kept for the next time
					const isThere = microphones?.some(({ id }) => id === microphoneId);
					const started = recordingApi.start({
						id: isThere ? microphoneId : null,
						onEvent,
					});
					try {
						await started;
						if (session === current) set({ status: "recording" });
					} catch (error) {
						set({ status: "idle", error: getRecordingErrorText({ error }) });
					}
				},
				stop: finish,
				discard: () => set({ take: null, seconds: 0, error: null }),
				save: async () => {
					const file = getTakeFile(get());
					if (!file || get().status !== "idle") return;
					set({ status: "saving", error: null });
					try {
						const editor = EditorCore.getInstance();
						const asset = await addFileToProject({ editor, file });
						if (get().shouldInsert) addAssetToTimeline({ editor, asset });
						set({ take: null, seconds: 0 });
						toast.success("Gravação adicionada", {
							description: `${asset.name} foi para os seus arquivos`,
							action: {
								label: "Ver",
								onClick: () =>
									useAssetsPanelStore.getState().requestRevealMedia(asset.id),
							},
						});
					} catch (error) {
						console.warn("Recording:", error);
						set({ error: "Não foi possível salvar a gravação. Tente de novo." });
					} finally {
						set({ status: "idle" });
					}
				},
			};
		},
		{
			name: "recording",
			partialize: ({ microphoneId, shouldClean, shouldInsert }) => ({
				microphoneId,
				shouldClean,
				shouldInsert,
			}),
		},
	),
);
