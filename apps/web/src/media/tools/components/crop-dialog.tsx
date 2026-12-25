"use client";

import { WandSparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import type { MediaAsset } from "@/media/types";
import { cn } from "@/utils/ui";
import { type CropRect, findAutoCrop, FULL_CROP } from "../auto-crop";
import { addFileToProject } from "../store";

const ASPECTS: { label: string; value: number | null }[] = [
	{ label: "Livre", value: null },
	{ label: "1:1", value: 1 },
	{ label: "16:9", value: 16 / 9 },
	{ label: "9:16", value: 9 / 16 },
	{ label: "4:3", value: 4 / 3 },
	{ label: "4:5", value: 4 / 5 },
];

const MIN_SIZE = 0.05;
const ANALYSIS_SIZE = 160;

/** -1 is the left or top side, 1 the right or bottom one, 0 leaves it alone. */
interface Handle {
	x: -1 | 0 | 1;
	y: -1 | 0 | 1;
	cursor: string;
}

const HANDLES: Handle[] = [
	{ x: -1, y: -1, cursor: "nwse-resize" },
	{ x: 1, y: -1, cursor: "nesw-resize" },
	{ x: -1, y: 1, cursor: "nesw-resize" },
	{ x: 1, y: 1, cursor: "nwse-resize" },
	{ x: 0, y: -1, cursor: "ns-resize" },
	{ x: 0, y: 1, cursor: "ns-resize" },
	{ x: -1, y: 0, cursor: "ew-resize" },
	{ x: 1, y: 0, cursor: "ew-resize" },
];

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

function centerCrop({ ratio }: { ratio: number | null }): CropRect {
	if (ratio === null) return FULL_CROP;
	const width = Math.min(1, ratio);
	const height = width / ratio;
	return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

/** `ratio` is width / height in fractions of the image, or null when free. */
function resizeCrop({
	start,
	handle,
	dx,
	dy,
	ratio,
}: {
	start: CropRect;
	handle: Handle;
	dx: number;
	dy: number;
	ratio: number | null;
}): CropRect {
	const right = start.x + start.width;
	const bottom = start.y + start.height;
	const maxWidth =
		handle.x < 0 ? right : handle.x > 0 ? 1 - start.x : start.width;
	const maxHeight =
		handle.y < 0 ? bottom : handle.y > 0 ? 1 - start.y : start.height;
	let width = clamp(start.width + dx * handle.x, MIN_SIZE, maxWidth);
	let height = clamp(start.height + dy * handle.y, MIN_SIZE, maxHeight);
	if (ratio !== null) {
		width = Math.min(Math.max(width, height * ratio), maxWidth, maxHeight * ratio);
		height = width / ratio;
	}
	return {
		x: handle.x < 0 ? right - width : start.x,
		y: handle.y < 0 ? bottom - height : start.y,
		width,
		height,
	};
}

async function renderCrop({
	asset,
	crop,
}: {
	asset: MediaAsset;
	crop: CropRect;
}): Promise<File> {
	const image = await createImageBitmap(asset.file);
	const width = Math.max(1, Math.round(crop.width * image.width));
	const height = Math.max(1, Math.round(crop.height * image.height));
	const canvas = new OffscreenCanvas(width, height);
	canvas
		.getContext("2d")
		?.drawImage(
			image,
			Math.round(crop.x * image.width),
			Math.round(crop.y * image.height),
			width,
			height,
			0,
			0,
			width,
			height,
		);
	image.close();
	const isJpeg = asset.file.type === "image/jpeg";
	const blob = await canvas.convertToBlob({
		type: isJpeg ? "image/jpeg" : "image/png",
		quality: 0.95,
	});
	const baseName = asset.name.replace(/\.[^.]+$/, "");
	return new File([blob], `${baseName} (cortada).${isJpeg ? "jpg" : "png"}`, {
		type: blob.type,
	});
}

export function CropDialogContent({
	asset,
	onClose,
}: {
	asset: MediaAsset;
	onClose: () => void;
}) {
	const editor = useEditor();
	const imageRef = useRef<HTMLImageElement>(null);
	const [url, setUrl] = useState<string>();
	const [size, setSize] = useState<{ width: number; height: number }>();
	const [aspect, setAspect] = useState<number | null>(null);
	const [crop, setCrop] = useState<CropRect>(FULL_CROP);
	const [isSaving, setIsSaving] = useState(false);

	useEffect(() => {
		const objectUrl = URL.createObjectURL(asset.file);
		setUrl(objectUrl);
		return () => URL.revokeObjectURL(objectUrl);
	}, [asset.file]);

	const toRatio = (value: number | null) =>
		value === null || !size ? null : (value * size.height) / size.width;

	const handleAuto = () => {
		const image = imageRef.current;
		if (!image || !size) return;
		const scale = Math.min(1, ANALYSIS_SIZE / Math.max(size.width, size.height));
		const width = Math.max(1, Math.round(size.width * scale));
		const height = Math.max(1, Math.round(size.height * scale));
		const context = new OffscreenCanvas(width, height).getContext("2d");
		if (!context) return;
		// Transparent areas count as background
		context.fillStyle = "#fff";
		context.fillRect(0, 0, width, height);
		context.drawImage(image, 0, 0, width, height);
		const pixels = context.getImageData(0, 0, width, height);
		setCrop(findAutoCrop({ pixels, aspect }));
	};

	const startDrag = ({
		event,
		handle,
	}: {
		event: React.PointerEvent;
		handle: Handle | null;
	}) => {
		const bounds = imageRef.current?.getBoundingClientRect();
		if (!bounds || event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const start = crop;
		const ratio = toRatio(aspect);
		const move = (moveEvent: PointerEvent) => {
			const dx = (moveEvent.clientX - event.clientX) / bounds.width;
			const dy = (moveEvent.clientY - event.clientY) / bounds.height;
			setCrop(
				handle
					? resizeCrop({ start, handle, dx, dy, ratio })
					: {
							...start,
							x: clamp(start.x + dx, 0, 1 - start.width),
							y: clamp(start.y + dy, 0, 1 - start.height),
						},
			);
		};
		const stop = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", stop);
			window.removeEventListener("pointercancel", stop);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", stop);
		window.addEventListener("pointercancel", stop);
	};

	const handleSave = async () => {
		setIsSaving(true);
		try {
			const file = await renderCrop({ asset, crop });
			const added = await addFileToProject({ editor, file });
			toast.success(`${added.name} foi para os seus arquivos`);
			onClose();
		} catch (error) {
			toast.error("Não foi possível cortar a imagem", {
				description: error instanceof Error ? error.message : undefined,
			});
			setIsSaving(false);
		}
	};

	return (
		<DialogContent className="max-w-3xl">
			<DialogHeader>
				<DialogTitle>Cortar imagem</DialogTitle>
				<DialogDescription>
					Arraste a moldura ou use Automático para achar o assunto. A original é mantida.
				</DialogDescription>
			</DialogHeader>
			<DialogBody>
				<div className="flex flex-wrap items-center gap-1.5">
					<Button variant="secondary" size="sm" onClick={handleAuto}>
						<WandSparkles />
						Automático
					</Button>
					<div className="bg-border mx-1 h-5 w-px" />
					{ASPECTS.map(({ label, value }) => (
						<Button
							key={label}
							size="sm"
							variant="ghost"
							aria-pressed={aspect === value}
							className={cn(aspect === value && "bg-accent")}
							onClick={() => {
								setAspect(value);
								setCrop(centerCrop({ ratio: toRatio(value) }));
							}}
						>
							{label}
						</Button>
					))}
					{size && (
						<span className="text-muted-foreground ml-auto text-xs tabular-nums">
							{Math.round(crop.width * size.width)} ×{" "}
							{Math.round(crop.height * size.height)}
						</span>
					)}
				</div>
				<div className="bg-muted/40 flex justify-center overflow-hidden rounded-md p-3">
					<div className="relative select-none">
						{/* biome-ignore lint/performance/noImgElement: local file */}
						<img
							ref={imageRef}
							src={url}
							alt={asset.name}
							draggable={false}
							className="block max-h-[50vh] max-w-full"
							onLoad={(event) =>
								setSize({
									width: event.currentTarget.naturalWidth,
									height: event.currentTarget.naturalHeight,
								})
							}
						/>
						<div className="absolute inset-0 overflow-hidden">
							<div
								className="absolute shadow-[0_0_0_9999px_rgba(0,0,0,0.6)]"
								style={{
									left: `${crop.x * 100}%`,
									top: `${crop.y * 100}%`,
									width: `${crop.width * 100}%`,
									height: `${crop.height * 100}%`,
								}}
							/>
						</div>
						<div
							data-crop-frame
							className="absolute cursor-move touch-none border border-white"
							style={{
								left: `${crop.x * 100}%`,
								top: `${crop.y * 100}%`,
								width: `${crop.width * 100}%`,
								height: `${crop.height * 100}%`,
							}}
							onPointerDown={(event) => startDrag({ event, handle: null })}
						>
							<div className="pointer-events-none absolute inset-y-0 left-1/3 w-1/3 border-x border-white/30" />
							<div className="pointer-events-none absolute inset-x-0 top-1/3 h-1/3 border-y border-white/30" />
							{HANDLES.filter(
								({ x, y }) => aspect === null || (x !== 0 && y !== 0),
							).map((handle) => (
								<div
									key={`${handle.x},${handle.y}`}
									className="absolute size-3 -translate-1/2 rounded-full border border-black/30 bg-white"
									style={{
										left: `${(handle.x + 1) * 50}%`,
										top: `${(handle.y + 1) * 50}%`,
										cursor: handle.cursor,
									}}
									onPointerDown={(event) => startDrag({ event, handle })}
								/>
							))}
						</div>
					</div>
				</div>
			</DialogBody>
			<DialogFooter>
				<Button variant="outline" onClick={onClose}>
					Cancelar
				</Button>
				<Button onClick={handleSave} disabled={isSaving || !size}>
					{isSaving ? "Salvando..." : "Salvar imagem cortada"}
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}
