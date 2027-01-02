"use client";

import { useEffect, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { usePreviewViewport } from "@/preview/components/preview-viewport";
import { cancelMarking, trackArea } from "@/tracking/store";

interface Point {
	x: number;
	y: number;
}

const MIN_SCREEN_SIZE = 8;

/** Covers the preview while the user draws a box around an object. */
export function ObjectPicker() {
	const editor = useEditor();
	const viewport = usePreviewViewport();
	const [corners, setCorners] = useState<[Point, Point] | null>(null);

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			cancelMarking();
		};
		window.addEventListener("keydown", handleKeyDown, true);
		return () => window.removeEventListener("keydown", handleKeyDown, true);
	}, []);

	const toCanvas = (event: React.PointerEvent): Point | null => {
		const point = viewport.screenToCanvas(event);
		const size = editor.project.getActive()?.settings.canvasSize;
		if (!point || !size) return null;
		return {
			x: Math.max(0, Math.min(size.width, point.x)),
			y: Math.max(0, Math.min(size.height, point.y)),
		};
	};

	const handlePointerDown = (event: React.PointerEvent) => {
		if (event.button !== 0) return;
		const point = toCanvas(event);
		if (!point) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		setCorners([point, point]);
	};

	const handlePointerMove = (event: React.PointerEvent) => {
		const point = corners && toCanvas(event);
		if (point) setCorners([corners[0], point]);
	};

	const handlePointerUp = (event: React.PointerEvent) => {
		if (!corners) return;
		const [from, to] = [corners[0], toCanvas(event) ?? corners[1]];
		setCorners(null);
		const area = {
			x: Math.min(from.x, to.x),
			y: Math.min(from.y, to.y),
			width: Math.abs(from.x - to.x),
			height: Math.abs(from.y - to.y),
		};
		const scale = viewport.getDisplayScale();
		if (
			area.width * scale.x < MIN_SCREEN_SIZE ||
			area.height * scale.y < MIN_SCREEN_SIZE
		) {
			return;
		}
		void trackArea({ editor, area });
	};

	const overlayCorners = corners?.map(({ x, y }) =>
		viewport.canvasToOverlay({ canvasX: x, canvasY: y }),
	);

	return (
		<div
			className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none"
			role="application"
			aria-label="Marcar objeto no vídeo"
			onPointerDown={handlePointerDown}
			onPointerMove={handlePointerMove}
			onPointerUp={handlePointerUp}
			onPointerCancel={() => setCorners(null)}
			onDragStart={(event) => event.preventDefault()}
		>
			{overlayCorners && (
				<div
					className="border-primary bg-primary/15 absolute rounded-xs border-2"
					style={{
						left: Math.min(overlayCorners[0].x, overlayCorners[1].x),
						top: Math.min(overlayCorners[0].y, overlayCorners[1].y),
						width: Math.abs(overlayCorners[0].x - overlayCorners[1].x),
						height: Math.abs(overlayCorners[0].y - overlayCorners[1].y),
					}}
				/>
			)}
			{!corners && (
				<div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
					<span className="rounded-md bg-black/75 px-3 py-1.5 text-xs text-white">
						Arraste um quadrado em volta do objeto. Esc cancela.
					</span>
				</div>
			)}
		</div>
	);
}
