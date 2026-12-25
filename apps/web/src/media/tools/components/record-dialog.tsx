"use client";

import { Mic, Square } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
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
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import { recordingToWavFile } from "../audio-files";
import { addAssetToTimeline, addFileToProject } from "../store";

interface Session {
	recorder: MediaRecorder;
	stream: MediaStream;
	context: AudioContext;
	timer: ReturnType<typeof setInterval>;
}

function endSession({ session }: { session: Session }): void {
	clearInterval(session.timer);
	for (const track of session.stream.getTracks()) track.stop();
	void session.context.close();
}

function describeError({ error }: { error: unknown }): string {
	if (error instanceof DOMException) {
		if (error.name === "NotAllowedError") {
			return "Permita o uso do microfone no app e nas configurações de privacidade do Windows.";
		}
		if (error.name === "NotFoundError") return "Nenhum microfone encontrado.";
		if (error.name === "NotReadableError") {
			return "O microfone está sendo usado por outro programa.";
		}
	}
	return error instanceof Error ? error.message : "Tente novamente";
}

function formatTime({ seconds }: { seconds: number }): string {
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${Math.floor(seconds % 60)
		.toString()
		.padStart(2, "0")}`;
}

export function RecordDialogContent({ onClose }: { onClose: () => void }) {
	const editor = useEditor();
	const cleanId = useId();
	const timelineId = useId();
	const sessionRef = useRef<Session | null>(null);
	const isOpenRef = useRef(true);
	const [status, setStatus] = useState<
		"idle" | "starting" | "recording" | "saving"
	>("idle");
	const [seconds, setSeconds] = useState(0);
	const [level, setLevel] = useState(0);
	const [recording, setRecording] = useState<{ blob: Blob; url: string }>();
	const [shouldClean, setShouldClean] = useState(true);
	const [shouldInsert, setShouldInsert] = useState(true);

	useEffect(() => {
		isOpenRef.current = true;
		return () => {
			isOpenRef.current = false;
			const session = sessionRef.current;
			sessionRef.current = null;
			// Closing the dialog must always release the microphone
			if (session) endSession({ session });
		};
	}, []);

	useEffect(
		() => () => {
			if (recording) URL.revokeObjectURL(recording.url);
		},
		[recording],
	);

	const start = async () => {
		setStatus("starting");
		setRecording(undefined);
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					noiseSuppression: shouldClean,
					autoGainControl: shouldClean,
					echoCancellation: false,
				},
			});
			if (!isOpenRef.current) {
				for (const track of stream.getTracks()) track.stop();
				return;
			}

			const context = new AudioContext();
			const analyser = new AnalyserNode(context, { fftSize: 1024 });
			new MediaStreamAudioSourceNode(context, { mediaStream: stream }).connect(
				analyser,
			);
			const samples = new Float32Array(analyser.fftSize);
			const startedAt = performance.now();
			const timer = setInterval(() => {
				analyser.getFloatTimeDomainData(samples);
				const power = samples.reduce((sum, value) => sum + value * value, 0);
				const decibels = 10 * Math.log10(power / samples.length + 1e-10);
				setLevel(Math.min(1, Math.max(0, (decibels + 60) / 55)));
				setSeconds((performance.now() - startedAt) / 1000);
			}, 60);

			const recorder = new MediaRecorder(stream, {
				audioBitsPerSecond: 256_000,
			});
			const session: Session = { recorder, stream, context, timer };
			const chunks: Blob[] = [];
			recorder.ondataavailable = ({ data }) => chunks.push(data);
			recorder.onstop = () => {
				// Also reached when the microphone is unplugged
				if (sessionRef.current !== session) return;
				sessionRef.current = null;
				endSession({ session });
				const blob = new Blob(chunks, { type: recorder.mimeType });
				setRecording({ blob, url: URL.createObjectURL(blob) });
				setLevel(0);
				setStatus("idle");
			};
			sessionRef.current = session;
			recorder.start(1000);
			setSeconds(0);
			setStatus("recording");
		} catch (error) {
			if (!isOpenRef.current) return;
			toast.error("Não foi possível começar a gravar", {
				description: describeError({ error }),
			});
			setStatus("idle");
		}
	};

	const stop = useCallback(() => sessionRef.current?.recorder.stop(), []);

	const save = async () => {
		if (!recording) return;
		setStatus("saving");
		try {
			const time = new Date().toLocaleTimeString([], { hour12: false });
			const file = await recordingToWavFile({
				recording: recording.blob,
				name: `Gravação ${time.replaceAll(":", "-")}`,
			});
			const asset = await addFileToProject({ editor, file });
			if (shouldInsert) addAssetToTimeline({ editor, asset });
			toast.success(`${asset.name} foi para os seus arquivos`);
			onClose();
		} catch (error) {
			toast.error("Não foi possível salvar a gravação", {
				description: error instanceof Error ? error.message : undefined,
			});
			setStatus("idle");
		}
	};

	const isRecording = status === "recording";

	return (
		<DialogContent>
			<DialogHeader>
				<DialogTitle>Gravar áudio</DialogTitle>
				<DialogDescription>
					Grave uma narração com o microfone.
				</DialogDescription>
			</DialogHeader>
			<DialogBody className="gap-6">
				<div className="flex flex-col items-center gap-4 py-2">
					<button
						type="button"
						aria-label={isRecording ? "Parar gravação" : "Começar gravação"}
						disabled={status === "starting" || status === "saving"}
						onClick={isRecording ? stop : start}
						className="bg-destructive flex size-16 cursor-pointer items-center justify-center rounded-full text-white transition-shadow disabled:opacity-50"
						style={{
							boxShadow: `0 0 0 ${level * 18}px color-mix(in srgb, var(--destructive) 25%, transparent)`,
						}}
					>
						{isRecording ? (
							<Square className="size-6 fill-current" />
						) : (
							<Mic className="size-7" />
						)}
					</button>
					<span className="text-2xl tabular-nums">
						{formatTime({ seconds })}
					</span>
				</div>
				{recording && (
					// biome-ignore lint/a11y/useMediaCaption: the user's own recording
					<audio controls src={recording.url} className="h-9 w-full" />
				)}
				<div className="flex items-center justify-between">
					<Label htmlFor={cleanId}>Reduzir ruído ao gravar</Label>
					<Switch
						id={cleanId}
						className="data-[state=unchecked]:bg-muted"
						checked={shouldClean}
						disabled={status !== "idle"}
						onCheckedChange={setShouldClean}
					/>
				</div>
				<div className="flex items-center justify-between">
					<Label htmlFor={timelineId}>Colocar na linha do tempo, no cursor</Label>
					<Switch
						id={timelineId}
						className="data-[state=unchecked]:bg-muted"
						checked={shouldInsert}
						onCheckedChange={setShouldInsert}
					/>
				</div>
			</DialogBody>
			<DialogFooter>
				<Button variant="outline" onClick={onClose}>
					Cancelar
				</Button>
				<Button onClick={save} disabled={!recording || status !== "idle"}>
					{status === "saving" ? "Salvando..." : "Salvar gravação"}
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}
