import { useCallback, useSyncExternalStore } from "react";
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

/** Shows only one panel, on the whole screen. */
export function useFullscreen({
	containerRef,
}: {
	containerRef: React.RefObject<HTMLElement | null>;
}) {
	const toggleFullscreen = useCallback(() => {
		if (document.fullscreenElement) {
			void document.exitFullscreen();
			return;
		}
		containerRef.current?.requestFullscreen().catch((error) => {
			console.error("Failed to enter fullscreen:", error);
			toast.error("Não foi possível abrir em tela cheia");
		});
	}, [containerRef]);

	return { toggleFullscreen };
}
