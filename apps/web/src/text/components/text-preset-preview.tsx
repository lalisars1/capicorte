import { useEffect, useRef } from "react";
import { drawStyledText } from "@/text/draw";
import {
	getTextMeasurementContext,
	measureTextElement,
} from "@/text/measure-element";
import { resolveTextMotion } from "@/text/motion";
import type { TextPreset } from "@/text/presets";
import { readTextStyle } from "@/text/style";
import type { TextElement } from "@/timeline";
import { buildTextElement } from "@/timeline/element-utils";
import { ZERO_MEDIA_TIME } from "@/wasm";

const WIDTH = 224;
const HEIGHT = 126;
/** The one where a text of the normal size fits the card. */
const MEASURED_HEIGHT = 300;
const LOOP_SECONDS = 3.5;
const STILL_SECONDS = 2;

function drawPreview({
	canvas,
	preset,
	seconds,
}: {
	canvas: HTMLCanvasElement;
	preset: TextPreset;
	seconds: number;
}) {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	const element = {
		...buildTextElement({
			raw: { params: preset.params },
			startTime: ZERO_MEDIA_TIME,
		}),
		id: preset.id,
	} as TextElement;
	const layout = measureTextElement({
		element,
		canvasHeight: MEASURED_HEIGHT,
		localTime: 0,
		ctx: getTextMeasurementContext(),
	});
	const { width, height } = layout.visualRect;
	const scale = Math.min(1.1, (WIDTH * 0.8) / width, (HEIGHT * 0.6) / height);
	ctx.clearRect(0, 0, WIDTH, HEIGHT);
	ctx.save();
	ctx.translate(WIDTH / 2, HEIGHT / 2);
	ctx.scale(scale, scale);
	drawStyledText({
		ctx,
		layout,
		textColor: String(element.params.color),
		background: layout.resolvedBackground,
		backgroundColor: String(element.params["background.color"]),
		style: readTextStyle({ params: element.params }),
		motion: resolveTextMotion({
			params: element.params,
			seconds,
			duration: LOOP_SECONDS,
		}),
	});
	ctx.restore();
}

/** Drawn like in the video, and moving while the mouse is over it. */
export function TextPresetPreview({ preset }: { preset: TextPreset }) {
	const ref = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) return;
		const card = canvas.closest(".group") ?? canvas;
		let frame = 0;

		const stop = () => {
			cancelAnimationFrame(frame);
			drawPreview({ canvas, preset, seconds: STILL_SECONDS });
		};
		const play = () => {
			cancelAnimationFrame(frame);
			const startedAt = performance.now();
			const tick = (now: number) => {
				const seconds = Math.max(0, now - startedAt) / 1000;
				drawPreview({ canvas, preset, seconds: seconds % LOOP_SECONDS });
				frame = requestAnimationFrame(tick);
			};
			frame = requestAnimationFrame(tick);
		};
		stop();
		card.addEventListener("pointerenter", play);
		card.addEventListener("pointerleave", stop);
		return () => {
			cancelAnimationFrame(frame);
			card.removeEventListener("pointerenter", play);
			card.removeEventListener("pointerleave", stop);
		};
	}, [preset]);

	return (
		<canvas
			ref={ref}
			width={WIDTH}
			height={HEIGHT}
			aria-hidden="true"
			className="size-full bg-linear-to-br from-zinc-600 to-zinc-800"
		/>
	);
}
