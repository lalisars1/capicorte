import { useKeybindingsStore } from "@/actions/keybindings-store";
import type { EditorCore } from "@/core";
import { getEditorPath } from "@/site/desktop";
import { ToolError } from "./input";

const MAX_OPEN_WAIT_MS = 90_000;
const MAX_DRAG_WAIT_MS = 15_000;

export type Navigate = (path: string) => void;

const isLoading = () => useKeybindingsStore.getState().isLoadingProject;

async function waitUntil({
	isDone,
	maxMs,
}: {
	isDone: () => boolean;
	maxMs: number;
}): Promise<boolean> {
	const deadline = performance.now() + maxMs;
	while (!isDone()) {
		if (performance.now() > deadline) return false;
		await new Promise((resolve) => setTimeout(resolve, 40));
	}
	return true;
}

/** Not while the project loads, nor in the middle of what the user drags. */
export async function waitForEditor({ editor }: { editor: EditorCore }) {
	await waitUntil({ isDone: () => !isLoading(), maxMs: MAX_OPEN_WAIT_MS });
	const isFree = await waitUntil({
		isDone: () => !editor.timeline.isPreviewActive(),
		maxMs: MAX_DRAG_WAIT_MS,
	});
	if (!isFree) {
		throw new ToolError(
			"A pessoa está mexendo em um valor agora. Tente de novo em alguns segundos.",
		);
	}
}

/** The same steps as leaving the project with the button. */
export async function leaveProject({ editor }: { editor: EditorCore }) {
	if (editor.project.getExportState().isExporting) {
		throw new ToolError("Há uma exportação em andamento. Espere ou use cancel_export.");
	}
	if (!editor.project.getActiveOrNull()) return;
	editor.playback.pause();
	if (editor.save.getIsDirty()) await editor.save.flush();
	await editor.project.prepareExit();
	editor.project.closeProject();
}

/** Resolves once the editor shows the project. */
export async function showProject({
	editor,
	id,
	navigate,
}: {
	editor: EditorCore;
	id: string;
	navigate: Navigate;
}) {
	// The project can be active before the page starts to load it again
	let hasStarted = false;
	const stop = useKeybindingsStore.subscribe((state) => {
		if (state.isLoadingProject) hasStarted = true;
	});
	try {
		navigate(getEditorPath({ projectId: id }));
		const isDone = await waitUntil({
			isDone: () => hasStarted && !isLoading(),
			maxMs: MAX_OPEN_WAIT_MS,
		});
		if (!isDone || editor.project.getActiveOrNull()?.metadata.id !== id) {
			throw new ToolError("O projeto não abriu. Peça para a pessoa olhar o Capicorte.");
		}
	} finally {
		stop();
	}
}
