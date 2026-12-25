"use client";

import { useEffect, useId, useRef, useState } from "react";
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
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import type { MediaAsset } from "@/media/types";
import { enhanceMediaFile } from "../audio-files";
import { addFileToProject } from "../store";

function useObjectUrl({ file }: { file: File | null }): string | undefined {
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (!file) {
			setUrl(undefined);
			return;
		}
		const objectUrl = URL.createObjectURL(file);
		setUrl(objectUrl);
		return () => URL.revokeObjectURL(objectUrl);
	}, [file]);
	return url;
}

function AmountSlider({
	label,
	value,
	disabled,
	onChange,
}: {
	label: string;
	value: number;
	disabled: boolean;
	onChange: (value: number) => void;
}) {
	return (
		<div className="flex flex-col gap-2.5">
			<div className="flex justify-between text-sm">
				<span>{label}</span>
				<span className="text-muted-foreground tabular-nums">{value}%</span>
			</div>
			<Slider
				aria-label={label}
				value={[value]}
				max={100}
				step={5}
				disabled={disabled}
				onValueChange={([next]) => onChange(next)}
			/>
		</div>
	);
}

function PreviewPlayer({ label, url }: { label: string; url?: string }) {
	return (
		<div className="flex items-center gap-3">
			<span className="text-muted-foreground w-16 shrink-0 text-xs">
				{label}
			</span>
			{/* biome-ignore lint/a11y/useMediaCaption: preview of the user's own file */}
			<audio controls src={url} className="h-9 w-full" />
		</div>
	);
}

export function EnhanceDialogContent({
	asset,
	onClose,
}: {
	asset: MediaAsset;
	onClose: () => void;
}) {
	const editor = useEditor();
	const switchId = useId();
	const [noiseReduction, setNoiseReduction] = useState(60);
	const [voiceBoost, setVoiceBoost] = useState(50);
	const [normalize, setNormalize] = useState(true);
	const [progress, setProgress] = useState<number | null>(null);
	const [result, setResult] = useState<File | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const isOpenRef = useRef(true);
	const originalUrl = useObjectUrl({ file: asset.file });
	const resultUrl = useObjectUrl({ file: result });
	const isBusy = progress !== null || isSaving;

	useEffect(() => {
		isOpenRef.current = true;
		return () => {
			isOpenRef.current = false;
		};
	}, []);

	const handleProcess = async () => {
		setResult(null);
		setProgress(0);
		try {
			const file = await enhanceMediaFile({
				file: asset.file,
				name: asset.name,
				isVideo: asset.type === "video",
				options: {
					noiseReduction: noiseReduction / 100,
					voiceBoost: voiceBoost / 100,
					normalize,
				},
				onProgress: (value) => isOpenRef.current && setProgress(value * 100),
			});
			if (isOpenRef.current) setResult(file);
		} catch (error) {
			if (!isOpenRef.current) return;
			toast.error("Não foi possível melhorar o áudio", {
				description: error instanceof Error ? error.message : undefined,
			});
		} finally {
			if (isOpenRef.current) setProgress(null);
		}
	};

	const handleSave = async () => {
		if (!result) return;
		setIsSaving(true);
		try {
			const added = await addFileToProject({ editor, file: result });
			toast.success(`${added.name} foi para os seus arquivos`);
			onClose();
		} catch (error) {
			toast.error("Não foi possível salvar o áudio", {
				description: error instanceof Error ? error.message : undefined,
			});
			setIsSaving(false);
		}
	};

	/** A result made with other settings would be misleading. */
	const change =
		<T,>(set: (value: T) => void) =>
		(value: T) => {
			set(value);
			setResult(null);
		};

	return (
		<DialogContent>
			<DialogHeader>
				<DialogTitle>Melhorar áudio</DialogTitle>
				<DialogDescription>
					Remove ruído de fundo constante e destaca a voz. O original é mantido.
				</DialogDescription>
			</DialogHeader>
			<DialogBody className="gap-6">
				<AmountSlider
					label="Remover ruído"
					value={noiseReduction}
					disabled={isBusy}
					onChange={change(setNoiseReduction)}
				/>
				<AmountSlider
					label="Destacar voz"
					value={voiceBoost}
					disabled={isBusy}
					onChange={change(setVoiceBoost)}
				/>
				<div className="flex items-center justify-between">
					<Label htmlFor={switchId}>Corrigir volume baixo</Label>
					<Switch
						id={switchId}
						className="data-[state=unchecked]:bg-muted"
						checked={normalize}
						disabled={isBusy}
						onCheckedChange={change(setNormalize)}
					/>
				</div>
				{progress !== null && <Progress value={progress} />}
				<div className="flex flex-col gap-2">
					<PreviewPlayer label="Original" url={originalUrl} />
					{result && <PreviewPlayer label="Melhorado" url={resultUrl} />}
				</div>
			</DialogBody>
			<DialogFooter>
				<Button
					variant={result ? "outline" : "default"}
					onClick={handleProcess}
					disabled={isBusy}
				>
					{progress !== null
						? "Processando..."
						: result
							? "Processar de novo"
							: "Processar"}
				</Button>
				{result && (
					<Button onClick={handleSave} disabled={isBusy}>
						{isSaving ? "Salvando..." : "Adicionar aos arquivos"}
					</Button>
				)}
			</DialogFooter>
		</DialogContent>
	);
}
