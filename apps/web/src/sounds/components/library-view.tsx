"use client";

import { Pause, Play, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { addAssetToTimeline, addFileToProject } from "@/media/tools/store";
import { encodeWav } from "@/media/tools/wav";
import {
	type LibrarySound,
	renderLibrarySound,
	SOUND_LIBRARY,
	SOUND_SAMPLE_RATE,
} from "@/sounds/library";

const files = new Map<string, File>();

function getSoundFile(sound: LibrarySound): File {
	const cached = files.get(sound.id);
	if (cached) return cached;
	const samples = renderLibrarySound(sound);
	const wav = encodeWav({
		buffer: {
			numberOfChannels: 1,
			sampleRate: SOUND_SAMPLE_RATE,
			length: samples.length,
			getChannelData: () => samples as Float32Array<ArrayBuffer>,
		},
	});
	const file = new File([wav], `${sound.name}.wav`, { type: "audio/wav" });
	files.set(sound.id, file);
	return file;
}

async function addSoundToTimeline({
	editor,
	sound,
}: {
	editor: EditorCore;
	sound: LibrarySound;
}) {
	const file = getSoundFile(sound);
	// Using a sound twice must not fill the project with copies
	const existing = editor.media
		.getAssets()
		.find(
			(asset) =>
				asset.type === "audio" &&
				asset.name === file.name &&
				asset.file.size === file.size,
		);
	const asset = existing ?? (await addFileToProject({ editor, file }));
	addAssetToTimeline({ editor, asset });
}

function normalize(text: string): string {
	return text
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase();
}

export function SoundLibraryView() {
	const editor = useEditor();
	const [query, setQuery] = useState("");
	const [playingId, setPlayingId] = useState<string | null>(null);
	const audioRef = useRef<HTMLAudioElement | null>(null);

	const stop = () => {
		const audio = audioRef.current;
		audioRef.current = null;
		if (audio) {
			audio.pause();
			URL.revokeObjectURL(audio.src);
		}
		setPlayingId(null);
	};

	useEffect(
		() => () => {
			audioRef.current?.pause();
		},
		[],
	);

	const toggle = (sound: LibrarySound) => {
		const wasPlaying = playingId === sound.id;
		stop();
		if (wasPlaying) return;
		const audio = new Audio(URL.createObjectURL(getSoundFile(sound)));
		audioRef.current = audio;
		const finish = () => audioRef.current === audio && stop();
		audio.addEventListener("ended", finish);
		audio.play().catch((error) => {
			console.error("Failed to play sound:", error);
			finish();
		});
		setPlayingId(sound.id);
	};

	const add = (sound: LibrarySound) => {
		addSoundToTimeline({ editor, sound }).catch((error) => {
			console.error("Failed to add sound:", error);
			toast.error("Não foi possível adicionar o som");
		});
	};

	const search = normalize(query.trim());
	const found = SOUND_LIBRARY.filter(({ name, category, keywords }) =>
		normalize(`${name} ${category} ${keywords}`).includes(search),
	);
	const categories = [...new Set(found.map(({ category }) => category))];

	return (
		<PanelView title="Efeitos sonoros">
			<Input
				placeholder="Buscar som"
				className="w-full"
				containerClassName="w-full pb-3"
				value={query}
				onChange={({ currentTarget }) => setQuery(currentTarget.value)}
				showClearIcon
				onClear={() => setQuery("")}
			/>
			{found.length === 0 && (
				<p className="text-muted-foreground text-sm">Nenhum som encontrado</p>
			)}
			{categories.map((category) => (
				<section key={category} className="pb-4">
					<h3 className="text-muted-foreground pb-1 text-xs font-medium">
						{category}
					</h3>
					{found
						.filter((sound) => sound.category === category)
						.map((sound) => (
							<div
								key={sound.id}
								className="hover:bg-accent/50 flex items-center rounded-sm pr-1"
							>
								<button
									type="button"
									className="flex min-w-0 flex-1 items-center gap-2.5 p-1.5 text-left text-sm"
									aria-label={`Ouvir ${sound.name}`}
									onClick={() => toggle(sound)}
								>
									<span className="bg-accent flex size-7 shrink-0 items-center justify-center rounded-sm [&_svg]:size-3.5">
										{playingId === sound.id ? <Pause /> : <Play />}
									</span>
									<span className="truncate">{sound.name}</span>
									<span className="text-muted-foreground ml-auto text-xs tabular-nums">
										{sound.seconds.toLocaleString("pt-BR", {
											maximumFractionDigits: 1,
										})}
										s
									</span>
								</button>
								<Button
									variant="text"
									size="icon"
									aria-label={`Adicionar ${sound.name} à linha do tempo`}
									title="Adicionar à linha do tempo"
									onClick={() => add(sound)}
								>
									<Plus />
								</Button>
							</div>
						))}
				</section>
			))}
		</PanelView>
	);
}
