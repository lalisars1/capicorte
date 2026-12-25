import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

function subscribeToFullscreen(onChange: () => void) {
	document.addEventListener("fullscreenchange", onChange);
	return () => document.removeEventListener("fullscreenchange", onChange);
}

function getFullscreenPanel(): HTMLElement | undefined {
	const element = document.fullscreenElement;
	return element instanceof HTMLElement && element !== document.documentElement
		? element
		: undefined;
}

/**
 * Where menus must be drawn. When only one panel is in fullscreen, anything
 * outside of it is invisible and would still block the mouse.
 */
export function usePortalContainer(): HTMLElement | undefined {
	return useSyncExternalStore(
		subscribeToFullscreen,
		getFullscreenPanel,
		() => undefined,
	);
}

let isWindowFullscreen = false;

/** Same result as the browser's fullscreen, made by the desktop window. */
async function setWindowFullscreen(isFullscreen: boolean) {
	const appWindow = window.__TAURI__?.window.getCurrentWindow();
	if (!appWindow) throw new Error("Not in the desktop app");
	await appWindow.setFullscreen(isFullscreen);
	isWindowFullscreen = isFullscreen;
	// Captured, because the editor has its own use for Escape
	if (isFullscreen) window.addEventListener("keydown", leaveOnEscape, true);
	else window.removeEventListener("keydown", leaveOnEscape, true);
}

function leaveOnEscape(event: KeyboardEvent) {
	if (event.key !== "Escape") return;
	// What is open closes first
	const isBusy =
		document.querySelector(
			":is([role=menu], [role=dialog], [role=listbox])[data-state=open]",
		) ||
		document.activeElement?.matches("input, textarea, [contenteditable]");
	if (isBusy) return;
	void setWindowFullscreen(false);
}

/** Without a container, the whole editor goes fullscreen. */
export function useFullscreen({
	containerRef,
}: {
	containerRef?: React.RefObject<HTMLElement | null>;
} = {}) {
	const [isFullscreen, setIsFullscreen] = useState(false);

	useEffect(() => {
		const handleChange = () => {
			setIsFullscreen(document.fullscreenElement !== null);
		};
		document.addEventListener("fullscreenchange", handleChange);
		return () => {
			document.removeEventListener("fullscreenchange", handleChange);
		};
	}, []);

	const toggleFullscreen = useCallback(() => {
		if (document.fullscreenElement) {
			void document.exitFullscreen();
			return;
		}
		if (isWindowFullscreen && !containerRef) {
			void setWindowFullscreen(false);
			return;
		}
		const target = containerRef
			? containerRef.current
			: document.documentElement;
		target
			?.requestFullscreen()
			.catch((error) => {
				// WebView2 sometimes refuses with "not granted"
				if (containerRef) throw error;
				return setWindowFullscreen(true);
			})
			.catch((error) => {
				console.error("Failed to enter fullscreen:", error);
				toast.error("Não foi possível abrir em tela cheia");
			});
	}, [containerRef]);

	return { isFullscreen, toggleFullscreen };
}
