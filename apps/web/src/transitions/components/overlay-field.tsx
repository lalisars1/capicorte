"use client";

import { Film, ImagePlus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { Button } from "@/components/ui/button";
import type { ParamDefinition } from "@/params";
import {
	OVERLAY_ACCEPT,
	OverlayFileError,
	readOverlayFile,
} from "@/transitions/custom/files";
import {
	OVERLAY_BACKGROUNDS,
	OVERLAY_ENTRANCES,
	OVERLAY_SIZE,
	OVERLAY_SWAP,
	type RecipeOverlay,
} from "@/transitions/custom/overlay";

type Field = ParamDefinition<keyof RecipeOverlay>;

const percent = ({
	key,
	label,
	min = 0,
	max = 1,
	initial,
}: {
	key: keyof RecipeOverlay;
	label: string;
	min?: number;
	max?: number;
	initial: number;
}): Field => ({
	key,
	label,
	type: "number",
	default: initial,
	min: Math.round(min * 100),
	max: Math.round(max * 100),
	step: 1,
	displayMultiplier: 100,
});

const choice = ({
	key,
	label,
	options,
}: {
	key: keyof RecipeOverlay;
	label: string;
	options: ReadonlyArray<{ value: string; name: string }>;
}): Field => ({
	key,
	label,
	type: "select",
	default: options[0].value,
	options: options.map(({ value, name }) => ({ value, label: name })),
});

function getFields({ overlay }: { overlay: RecipeOverlay }): Field[] {
	return [
		percent({ key: "swapAt", label: "Momento da troca", ...OVERLAY_SWAP, initial: 0.5 }),
		choice({ key: "background", label: "Fundo", options: OVERLAY_BACKGROUNDS }),
		choice({
			key: "entrance",
			label: "Entrada e saída",
			options: OVERLAY_ENTRANCES,
		}),
		percent({ key: "size", label: "Tamanho", ...OVERLAY_SIZE, initial: 1 }),
		percent({ key: "x", label: "Posição na horizontal", min: -1, initial: 0 }),
		percent({ key: "y", label: "Posição na vertical", min: -1, initial: 0 }),
		...(overlay.hasSound
			? [
					{
						key: "isSoundOn" as const,
						label: "Som do vídeo",
						type: "boolean" as const,
						default: true,
					},
				]
			: []),
		...(overlay.hasSound && overlay.isSoundOn
			? [percent({ key: "volume", label: "Volume", initial: 1 })]
			: []),
	];
}

/** The picture or video that passes in front, and how it does it. */
export function OverlayField({
	overlay,
	file,
	onPick,
	onChange,
	onRemove,
}: {
	overlay: RecipeOverlay | undefined;
	file: File | null;
	onPick: (picked: { overlay: RecipeOverlay; file: File }) => void;
	onChange: (values: Partial<RecipeOverlay>) => void;
	onRemove: () => void;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	const [isReading, setIsReading] = useState(false);

	const pick = async (picked: File) => {
		setIsReading(true);
		try {
			onPick({ overlay: await readOverlayFile({ file: picked }), file: picked });
		} catch (error) {
			console.warn("Could not use the file:", error);
			toast.error(
				error instanceof OverlayFileError
					? error.message
					: "Não foi possível abrir esse arquivo",
			);
		}
		setIsReading(false);
	};

	return (
		<>
			{overlay ? (
				<div className="flex items-center gap-3">
					<Thumbnail overlay={overlay} file={file} />
					<div className="flex min-w-0 flex-1 flex-col gap-1.5">
						<span className="truncate text-xs" title={overlay.name}>
							{overlay.name}
						</span>
						<div className="flex gap-1.5">
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={isReading}
								onClick={() => inputRef.current?.click()}
							>
								Trocar
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={onRemove}
							>
								<Trash2 />
								Tirar
							</Button>
						</div>
					</div>
				</div>
			) : (
				<div className="flex flex-col gap-2">
					<Button
						type="button"
						variant="outline"
						disabled={isReading}
						onClick={() => inputRef.current?.click()}
					>
						<ImagePlus />
						{isReading ? "Abrindo..." : "Escolher imagem ou vídeo"}
					</Button>
					<p className="text-muted-foreground text-xs">
						Passa na frente e o clipe troca por trás. Vídeos de até 10 segundos
						e arquivos de até 50 MB.
					</p>
				</div>
			)}
			{overlay &&
				getFields({ overlay }).map((field) => (
					<PropertyParamField
						key={field.key}
						param={field}
						value={overlay[field.key]}
						onPreview={(value) => onChange({ [field.key]: value })}
						onCommit={() => {}}
					/>
				))}
			{overlay?.kind === "video" && (
				<p className="text-muted-foreground text-xs">
					O vídeo fica mais rápido ou mais lento para caber na duração da
					transição.
					{overlay.hasSound && " A prévia daqui não tem som."}
				</p>
			)}
			<input
				ref={inputRef}
				type="file"
				accept={OVERLAY_ACCEPT}
				aria-label="Imagem ou vídeo por cima"
				className="hidden"
				onChange={(event) => {
					const picked = event.target.files?.[0];
					event.target.value = "";
					if (picked) void pick(picked);
				}}
			/>
		</>
	);
}

function Thumbnail({
	overlay,
	file,
}: {
	overlay: RecipeOverlay;
	file: File | null;
}) {
	const [url, setUrl] = useState<string | null>(null);

	useEffect(() => {
		if (!file || overlay.kind !== "image") {
			setUrl(null);
			return;
		}
		const created = URL.createObjectURL(file);
		setUrl(created);
		return () => URL.revokeObjectURL(created);
	}, [file, overlay.kind]);

	return (
		<div className="bg-accent flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded">
			{url ? (
				// biome-ignore lint/performance/noImgElement: it is already in the memory
				<img src={url} alt="" className="size-full object-contain" />
			) : (
				<Film className="text-muted-foreground size-5" />
			)}
		</div>
	);
}
