import { useEffect, useRef } from "react";
import { useCommittedRef } from "@/hooks/use-committed-ref";

/**
 * Tells when the user presses outside the container. The press itself still
 * reaches whatever is under the mouse, so nothing in the app gets stuck.
 */
export function useFocusLock<T extends HTMLElement = HTMLElement>({
	isActive,
	onDismiss,
}: {
	isActive: boolean;
	onDismiss: () => void;
}) {
	const containerRef = useRef<T>(null);
	const onDismissRef = useCommittedRef(onDismiss);

	useEffect(() => {
		if (!isActive) return;

		const handleOutsidePointerDown = (event: PointerEvent) => {
			const { target } = event;
			if (target instanceof Node && containerRef.current?.contains(target)) {
				return;
			}
			onDismissRef.current();
		};

		document.addEventListener("pointerdown", handleOutsidePointerDown, true);
		return () => {
			document.removeEventListener(
				"pointerdown",
				handleOutsidePointerDown,
				true,
			);
		};
	}, [isActive, onDismissRef]);

	return { containerRef };
}
