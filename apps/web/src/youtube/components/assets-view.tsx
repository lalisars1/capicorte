"use client";

import { Download, RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { formatStorageBytes } from "@/services/storage/quota";
import { isLinux } from "@/site/desktop";
import type { YoutubeChoice, YoutubeVideo } from "@/youtube/api";
import { useYoutubeStore } from "@/youtube/store";

const TOOLS_MB = { windows: 26, linux: 44 };
/** Good enough for most projects, without surprising anyone with gigabytes. */
const DEFAULT_HEIGHT = 1080;

function formatDuration({ seconds }: { seconds: number }): string {
	const total = Math.round(seconds);
	const [hours, minutes] = [Math.floor(total / 3600), Math.floor(total / 60)];
	const pad = (value: number) => String(value).padStart(2, "0");
	return hours > 0
		? `${hours}:${pad(minutes % 60)}:${pad(total % 60)}`
		: `${minutes}:${pad(total % 60)}`;
}

function getChoiceLabel({ choice }: { choice: YoutubeChoice }): string {
	const quality =
		choice.height === 0
			? "Só o áudio"
			: `${choice.height}p${choice.fps > 30 ? ` ${choice.fps} fps` : ""}`;
	return choice.size
		? `${quality} · ${formatStorageBytes({ bytes: choice.size })}`
		: quality;
}

export function YoutubeView() {
	const isReady = useYoutubeStore((state) => state.isReady);
	const error = useYoutubeStore((state) => state.error);
	const checkTools = useYoutubeStore((state) => state.checkTools);

	useEffect(() => {
		void checkTools();
	}, [checkTools]);

	return (
		<PanelView title="YouTube" contentClassName="flex flex-col gap-3 pb-4">
			<SearchVideo />
			{error && (
				<p role="alert" className="text-destructive text-xs">
					{error}
				</p>
			)}
			<Footer canUpdate={isReady === true} />
		</PanelView>
	);
}

/** They come by themselves, with the first search. */
function ToolsProgress() {
	const isReady = useYoutubeStore((state) => state.isReady);
	const task = useYoutubeStore((state) => state.task);
	const bytes = useYoutubeStore((state) => state.bytes);
	const megabytes = isLinux() ? TOOLS_MB.linux : TOOLS_MB.windows;

	if (task === "installing" && bytes > 0) {
		return (
			<div className="flex flex-col gap-2">
				<p className="text-muted-foreground text-xs">
					{isReady
						? "Atualizando as ferramentas..."
						: "Preparando a primeira busca. É só desta vez..."}
				</p>
				<Progress value={Math.min(99, bytes / (megabytes * 10_000))} />
			</div>
		);
	}
	if (isReady !== false || task) return null;
	return (
		<p className="text-muted-foreground text-xs">
			A primeira busca demora um pouco mais: o app baixa sozinho, do GitHub, os
			programas gratuitos yt-dlp e QuickJS (cerca de {megabytes} MB).
		</p>
	);
}

function SearchVideo() {
	const link = useYoutubeStore((state) => state.link);
	const video = useYoutubeStore((state) => state.video);
	const task = useYoutubeStore((state) => state.task);
	const setLink = useYoutubeStore((state) => state.setLink);
	const search = useYoutubeStore((state) => state.search);

	return (
		<>
			<form
				className="flex gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (link.trim()) void search();
				}}
			>
				<Input
					aria-label="Link do vídeo"
					placeholder="Cole o link do vídeo"
					containerClassName="min-w-0 flex-1"
					value={link}
					disabled={task !== null}
					onChange={({ currentTarget }) => setLink(currentTarget.value)}
				/>
				<Button
					type="submit"
					size="icon"
					variant="outline"
					aria-label="Buscar vídeo"
					title="Buscar vídeo"
					className="shrink-0"
					disabled={task !== null || !link.trim()}
				>
					{task === "searching" || task === "installing" ? (
						<Spinner />
					) : (
						<Search />
					)}
				</Button>
			</form>
			<ToolsProgress />
			{task === "searching" && (
				<p className="text-muted-foreground text-xs">
					Procurando o vídeo, leva alguns segundos...
				</p>
			)}
			{video && <VideoCard key={video.id} video={video} />}
		</>
	);
}

function VideoCard({ video }: { video: YoutubeVideo }) {
	const task = useYoutubeStore((state) => state.task);
	const bytes = useYoutubeStore((state) => state.bytes);
	const progress = useYoutubeStore((state) => state.progress);
	const download = useYoutubeStore((state) => state.download);
	const cancel = useYoutubeStore((state) => state.cancel);
	const choices = [...video.videos, ...(video.audio ? [video.audio] : [])];
	const [height, setHeight] = useState(
		() =>
			(
				video.videos.find((choice) => choice.height <= DEFAULT_HEIGHT) ??
				video.videos.at(-1) ??
				choices[0]
			).height,
	);
	const choice = choices.find((option) => option.height === height);
	const isBusy = task === "downloading" || task === "joining";

	return (
		<article className="flex flex-col gap-3">
			<div className="flex items-start gap-2.5">
				<div className="bg-muted relative aspect-video w-32 shrink-0 overflow-hidden rounded-md">
					{/* eslint-disable-next-line @next/next/no-img-element -- remote picture in a static export */}
					<img
						src={video.thumbnail}
						alt=""
						className="size-full object-contain"
					/>
					<span className="absolute right-1 bottom-1 rounded bg-black/80 px-1 text-xs text-white">
						{formatDuration({ seconds: video.seconds })}
					</span>
				</div>
				<div className="flex min-w-0 flex-1 flex-col gap-1">
					<h3
						className="line-clamp-3 text-sm leading-snug font-medium"
						title={video.title}
					>
						{video.title}
					</h3>
					<p className="text-muted-foreground truncate text-xs">
						{video.channel}
					</p>
				</div>
			</div>
			<Select
				value={String(height)}
				onValueChange={(value) => setHeight(Number(value))}
				disabled={task !== null}
			>
				<SelectTrigger aria-label="Qualidade" className="w-full">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{choices.map((option) => (
						<SelectItem key={option.height} value={String(option.height)}>
							{getChoiceLabel({ choice: option })}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			{isBusy ? (
				<div className="flex flex-col gap-2">
					<Progress value={(progress ?? 0) * 100} />
					<div className="flex h-7 items-center justify-between text-xs">
						<span className="text-muted-foreground tabular-nums">
							{task === "joining"
								? "Preparando o arquivo..."
								: bytes > 0
									? `Baixando: ${formatStorageBytes({ bytes })}`
									: "Começando..."}
						</span>
						{task === "downloading" && (
							<Button size="sm" variant="outline" onClick={cancel}>
								Cancelar
							</Button>
						)}
					</div>
				</div>
			) : (
				<Button
					disabled={task !== null || !choice}
					onClick={() => choice && void download(choice)}
				>
					<Download className="size-4" />
					Baixar para os arquivos
				</Button>
			)}
		</article>
	);
}

function Footer({ canUpdate }: { canUpdate: boolean }) {
	const task = useYoutubeStore((state) => state.task);
	const installTools = useYoutubeStore((state) => state.installTools);
	const isUpdating = task === "installing";

	return (
		<footer className="text-muted-foreground flex flex-col items-start gap-2 border-t pt-3 text-xs">
			<p>
				Baixe só vídeos seus, de licença livre ou que você tenha permissão para
				usar.
			</p>
			{canUpdate && (
				<Button
					size="sm"
					variant="ghost"
					className="-ml-2"
					title="Use quando os downloads pararem de funcionar"
					disabled={task !== null}
					onClick={() => void installTools()}
				>
					{isUpdating ? <Spinner /> : <RefreshCw className="size-3.5" />}
					Atualizar ferramentas
				</Button>
			)}
		</footer>
	);
}
