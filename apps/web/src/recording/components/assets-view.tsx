"use client";

import { Mic, Plus, Square, Trash2 } from "lucide-react";
import { useEffect, useId } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useObjectUrl } from "@/hooks/use-object-url";
import { getTakeFile, useRecordingStore } from "@/recording/store";
import { cn } from "@/utils/ui";

const REFRESH_MS = 2000;
const SILENCE_SECONDS = 2;
const SYSTEM_MICROPHONE = "system";

function formatTime({ seconds }: { seconds: number }): string {
	const pad = (value: number) => String(Math.floor(value)).padStart(2, "0");
	const time = `${pad((seconds / 60) % 60)}:${pad(seconds % 60)}`;
	return seconds < 3600 ? time : `${Math.floor(seconds / 3600)}:${time}`;
}

export function RecordingView() {
	const error = useRecordingStore((state) => state.error);
	const hasTake = useRecordingStore((state) => state.take !== null);

	return (
		<PanelView title="Gravar áudio" contentClassName="flex flex-col gap-4 pb-4">
			<MicrophoneSelect />
			<Recorder />
			{error && (
				<p role="alert" className="text-destructive text-xs">
					{error}
				</p>
			)}
			{hasTake && <TakeReview />}
			<Options />
		</PanelView>
	);
}

function MicrophoneSelect() {
	const labelId = useId();
	const microphones = useRecordingStore((state) => state.microphones);
	const microphoneId = useRecordingStore((state) => state.microphoneId);
	const status = useRecordingStore((state) => state.status);
	const setMicrophone = useRecordingStore((state) => state.setMicrophone);
	const loadMicrophones = useRecordingStore((state) => state.loadMicrophones);

	useEffect(() => {
		// Shows a microphone soon after it is plugged in
		void loadMicrophones();
		const timer = setInterval(() => void loadMicrophones(), REFRESH_MS);
		return () => clearInterval(timer);
	}, [loadMicrophones]);

	const systemName = microphones?.find(({ isDefault }) => isDefault)?.name;
	const chosen = microphones?.find(({ id }) => id === microphoneId);

	return (
		<div className="flex flex-col gap-2">
			<Label id={labelId}>Microfone</Label>
			{microphones?.length === 0 ? (
				<p className="text-muted-foreground text-xs">
					Nenhum microfone encontrado. Conecte um e ele aparece aqui sozinho.
				</p>
			) : (
				<Select
					value={chosen?.id ?? SYSTEM_MICROPHONE}
					disabled={!microphones || status !== "idle"}
					onValueChange={(value) =>
						setMicrophone(value === SYSTEM_MICROPHONE ? null : value)
					}
				>
					<SelectTrigger
						aria-labelledby={labelId}
						className="w-full"
						title={chosen?.name ?? systemName}
					>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value={SYSTEM_MICROPHONE}>
							Padrão do sistema{systemName ? `: ${systemName}` : ""}
						</SelectItem>
						{microphones?.map(({ id, name }) => (
							<SelectItem key={id} value={id}>
								{name}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			)}
		</div>
	);
}

function Recorder() {
	const microphones = useRecordingStore((state) => state.microphones);
	const status = useRecordingStore((state) => state.status);
	const seconds = useRecordingStore((state) => state.seconds);
	const hasTake = useRecordingStore((state) => state.take !== null);
	const start = useRecordingStore((state) => state.start);
	const stop = useRecordingStore((state) => state.stop);
	const hasSound = useRecordingStore((state) => state.hasSound);
	const isRecording = status === "recording";
	const isSilent = !hasSound && seconds >= SILENCE_SECONDS;

	return (
		<div className="bg-muted/40 flex flex-col items-center gap-3 rounded-lg border px-3 py-4">
			<span
				className={cn(
					"text-3xl font-medium tabular-nums",
					!isRecording && !hasTake && "text-muted-foreground",
				)}
			>
				{formatTime({ seconds })}
			</span>
			{!hasTake && <Levels />}
			{!hasTake && (
				<Button
					variant={isRecording ? "outline" : "destructive"}
					disabled={
						!isRecording && (status !== "idle" || !microphones?.length)
					}
					onClick={() => void (isRecording ? stop() : start())}
				>
					{isRecording ? (
						<Square className="size-3.5 fill-current" />
					) : status === "idle" ? (
						<Mic className="size-4" />
					) : (
						<Spinner />
					)}
					{isRecording
						? "Parar"
						: status === "processing"
							? "Preparando..."
							: status === "starting"
								? "Ligando o microfone..."
								: "Gravar"}
				</Button>
			)}
			{isSilent && (
				<p role="status" className="text-center text-xs text-amber-500">
					{isRecording ? "Não está chegando som." : "A gravação ficou sem som."}{" "}
					Veja se o microfone está ligado e sem o mudo.
				</p>
			)}
		</div>
	);
}

function Levels() {
	const levels = useRecordingStore((state) => state.levels);
	const isRecording = useRecordingStore(
		(state) => state.status === "recording",
	);
	return (
		<div aria-hidden className="flex h-10 w-full items-center gap-0.5">
			{levels.map((level, index) => (
				<span
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed row of bars
					key={index}
					className={cn(
						"min-h-0.5 flex-1 rounded-full",
						isRecording ? "bg-destructive" : "bg-muted-foreground/30",
					)}
					style={{ height: `${level * 100}%` }}
				/>
			))}
		</div>
	);
}

function TakeReview() {
	const take = useRecordingStore((state) => state.take);
	const shouldClean = useRecordingStore((state) => state.shouldClean);
	const status = useRecordingStore((state) => state.status);
	const save = useRecordingStore((state) => state.save);
	const discard = useRecordingStore((state) => state.discard);
	const file = getTakeFile({ take, shouldClean });
	const url = useObjectUrl({ file });
	const isBusy = status !== "idle";

	return (
		<div className="flex flex-col gap-3">
			{file ? (
				// biome-ignore lint/a11y/useMediaCaption: the user's own recording
				<audio controls src={url} className="h-9 w-full" />
			) : (
				<p className="text-muted-foreground flex h-9 items-center gap-2 text-xs">
					<Spinner />
					Reduzindo o ruído...
				</p>
			)}
			<div className="flex gap-2">
				<Button variant="outline" disabled={isBusy} onClick={discard}>
					<Trash2 className="size-4" />
					Descartar
				</Button>
				<Button
					className="flex-1"
					disabled={isBusy || !file}
					onClick={() => void save()}
				>
					{status === "saving" ? <Spinner /> : <Plus className="size-4" />}
					Adicionar
				</Button>
			</div>
		</div>
	);
}

function Options() {
	const cleanId = useId();
	const timelineId = useId();
	const status = useRecordingStore((state) => state.status);
	const shouldClean = useRecordingStore((state) => state.shouldClean);
	const shouldInsert = useRecordingStore((state) => state.shouldInsert);
	const setShouldClean = useRecordingStore((state) => state.setShouldClean);
	const setShouldInsert = useRecordingStore((state) => state.setShouldInsert);

	return (
		<div className="flex flex-col gap-3 border-t pt-4">
			<div className="flex items-center justify-between gap-3">
				<Label htmlFor={cleanId}>Reduzir ruído de fundo</Label>
				<Switch
					id={cleanId}
					className="data-[state=unchecked]:bg-muted"
					checked={shouldClean}
					disabled={status === "processing" || status === "saving"}
					onCheckedChange={setShouldClean}
				/>
			</div>
			<div className="flex items-center justify-between gap-3">
				<Label htmlFor={timelineId}>Colocar na linha do tempo, no cursor</Label>
				<Switch
					id={timelineId}
					className="data-[state=unchecked]:bg-muted"
					checked={shouldInsert}
					disabled={status === "saving"}
					onCheckedChange={setShouldInsert}
				/>
			</div>
		</div>
	);
}
