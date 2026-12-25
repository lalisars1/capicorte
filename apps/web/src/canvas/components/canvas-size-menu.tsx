"use client";

import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DEFAULT_CANVAS_PRESETS } from "@/canvas/sizes";
import {
	getShortSide,
	hasSameProportion,
	RESOLUTION_PRESETS,
} from "@/canvas/resolution";
import { useCanvasSize } from "@/canvas/use-canvas-size";
import { dimensionToAspectRatio } from "@/utils/geometry";

export function CanvasSizeMenu() {
	const { canvasSize, setResolution, setProportion } = useCanvasSize();
	const proportionIndex = DEFAULT_CANVAS_PRESETS.findIndex((preset) =>
		hasSameProportion({ left: preset, right: canvasSize }),
	);

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="outline"
					size="sm"
					className="h-7 tabular-nums"
					title="Resolução e proporção do vídeo"
				>
					{canvasSize.width} × {canvasSize.height}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				<DropdownMenuLabel>Resolução</DropdownMenuLabel>
				<DropdownMenuRadioGroup
					value={String(getShortSide(canvasSize))}
					onValueChange={(value) => setResolution(Number(value))}
				>
					{RESOLUTION_PRESETS.map(({ shortSide, label }) => (
						<DropdownMenuRadioItem key={shortSide} value={String(shortSide)}>
							{label}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
				<DropdownMenuSeparator />
				<DropdownMenuLabel>Proporção</DropdownMenuLabel>
				<DropdownMenuRadioGroup
					value={String(proportionIndex)}
					onValueChange={(value) =>
						setProportion(DEFAULT_CANVAS_PRESETS[Number(value)])
					}
				>
					{DEFAULT_CANVAS_PRESETS.map((preset, index) => (
						<DropdownMenuRadioItem
							key={dimensionToAspectRatio(preset)}
							value={String(index)}
						>
							{dimensionToAspectRatio(preset)}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
