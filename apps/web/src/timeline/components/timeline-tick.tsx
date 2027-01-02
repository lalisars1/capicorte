"use client";

import type { FrameRate } from "opencut-wasm";
import { timelineTimeToSnappedPixels } from "@/timeline";
import { formatRulerLabel } from "@/timeline/ruler-utils";

interface TimelineTickProps {
	time: number;
	timeInSeconds: number;
	zoomLevel: number;
	fps: FrameRate;
	showLabel: boolean;
}

export function TimelineTick({
	time,
	timeInSeconds,
	zoomLevel,
	fps,
	showLabel,
}: TimelineTickProps) {
	const leftPosition = timelineTimeToSnappedPixels({ time, zoomLevel });

	if (showLabel) {
		const label = formatRulerLabel({ timeInSeconds, fps });
		return (
			<span
				className="text-muted-foreground border-muted-foreground/40 absolute bottom-0 h-4 select-none border-l pl-2 text-[10px] leading-none font-medium tabular-nums"
				style={{ left: `${leftPosition}px` }}
			>
				{label}
			</span>
		);
	}

	return (
		<div
			className="border-muted-foreground/30 absolute bottom-0 h-1.5 border-l"
			style={{ left: `${leftPosition}px` }}
		/>
	);
}
