import { useEffect, useRef } from "react";
import { transitionMixer } from "@/services/renderer/transition-mixer";
import type { MixTransitionType } from "@/transitions";

const SIZE = 160;
const LOOP_MS = 2400;
const STILL_PROGRESS = 0.5;

let pictures: { from: OffscreenCanvas; to: OffscreenCanvas } | null = null;

function drawPicture({
	label,
	colors,
}: {
	label: string;
	colors: [string, string];
}): OffscreenCanvas {
	const canvas = new OffscreenCanvas(SIZE, SIZE);
	const ctx = canvas.getContext("2d");
	if (!ctx) return canvas;
	const gradient = ctx.createLinearGradient(0, 0, SIZE, SIZE);
	gradient.addColorStop(0, colors[0]);
	gradient.addColorStop(1, colors[1]);
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, SIZE, SIZE);
	ctx.fillStyle = "white";
	ctx.font = "bold 56px sans-serif";
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillText(label, SIZE / 2, SIZE / 2);
	return canvas;
}

function drawPreview({
	canvas,
	type,
	progress,
}: {
	canvas: HTMLCanvasElement;
	type: MixTransitionType;
	progress: number;
}) {
	pictures ??= {
		from: drawPicture({ label: "1", colors: ["#fbbf24", "#f43f5e"] }),
		to: drawPicture({ label: "2", colors: ["#38bdf8", "#4f46e5"] }),
	};
	transitionMixer.setPicture({ side: "from", source: pictures.from });
	transitionMixer.setPicture({ side: "to", source: pictures.to });
	const mixed = transitionMixer.mix({
		type,
		progress,
		pictureWidth: SIZE,
		pictureHeight: SIZE,
		area: { x: 0, y: 0, width: SIZE, height: SIZE },
	});
	canvas.getContext("2d")?.drawImage(mixed, 0, 0);
}

/** Still in the middle of the change, and moving while the mouse is over it. */
export function MixPreview({ type }: { type: MixTransitionType }) {
	const ref = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) return;
		const card = canvas.closest(".group") ?? canvas;
		let frame = 0;
		let isPlaying = false;
		let isMounted = true;

		void transitionMixer.prepare({ type }).then(() => {
			if (isMounted && !isPlaying) {
				drawPreview({ canvas, type, progress: STILL_PROGRESS });
			}
		});
		const play = () => {
			cancelAnimationFrame(frame);
			isPlaying = true;
			const startedAt = performance.now();
			const tick = (now: number) => {
				const loop = (Math.max(0, now - startedAt) % LOOP_MS) / LOOP_MS;
				const progress = Math.min(Math.max((loop - 0.15) / 0.7, 0), 1);
				drawPreview({ canvas, type, progress });
				frame = requestAnimationFrame(tick);
			};
			frame = requestAnimationFrame(tick);
		};
		const stop = () => {
			cancelAnimationFrame(frame);
			isPlaying = false;
			drawPreview({ canvas, type, progress: STILL_PROGRESS });
		};
		card.addEventListener("pointerenter", play);
		card.addEventListener("pointerleave", stop);
		return () => {
			isMounted = false;
			cancelAnimationFrame(frame);
			card.removeEventListener("pointerenter", play);
			card.removeEventListener("pointerleave", stop);
		};
	}, [type]);

	return (
		<canvas
			ref={ref}
			width={SIZE}
			height={SIZE}
			aria-hidden="true"
			className="size-full"
		/>
	);
}
