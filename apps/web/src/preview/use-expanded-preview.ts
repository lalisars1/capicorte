import { useCallback, useEffect, useState } from "react";

/** What uses Escape for itself while it is open. */
const BUSY_SELECTOR =
	':is([role=menu], [role=dialog], [role=listbox])[data-state=open], [aria-label="Marcar objeto no vídeo"]';

/** The preview over the other panels, inside the window of the app. */
export function useExpandedPreview() {
	const [isExpanded, setIsExpanded] = useState(false);
	const toggleExpanded = useCallback(() => setIsExpanded((is) => !is), []);

	useEffect(() => {
		if (!isExpanded) return;
		const leave = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || document.fullscreenElement) return;
			const isBusy =
				document.querySelector(BUSY_SELECTOR) ||
				document.activeElement?.matches("input, textarea, [contenteditable]");
			if (isBusy) return;
			// The editor would also drop the selection
			event.stopImmediatePropagation();
			setIsExpanded(false);
		};
		window.addEventListener("keydown", leave, true);
		return () => window.removeEventListener("keydown", leave, true);
	}, [isExpanded]);

	return { isExpanded, toggleExpanded };
}
