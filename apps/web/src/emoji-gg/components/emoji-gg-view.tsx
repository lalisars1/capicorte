"use client";

import { useEffect, useMemo, useState } from "react";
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
import type { Emoji } from "@/emoji-gg/api";
import {
	EMOJI_CATEGORIES,
	filterEmojis,
	isFreeToEarn,
	LICENSE_LABELS,
} from "@/emoji-gg/search";
import { useEmojiGgStore } from "@/emoji-gg/store";
import { cn } from "@/utils/ui";

const PAGE_SIZE = 60;
const ALL = "all";

export function EmojiGgView({ query }: { query: string }) {
	const { emojis, hasFailed, category, isFreeOnly, load } = useEmojiGgStore();
	const { setCategory, setIsFreeOnly } = useEmojiGgStore();

	useEffect(() => {
		void load();
	}, [load]);

	const found = useMemo(
		() => filterEmojis({ emojis: emojis ?? [], query, category, isFreeOnly }),
		[emojis, query, category, isFreeOnly],
	);

	if (hasFailed) {
		return (
			<div className="flex flex-col items-center gap-3 py-8 text-center">
				<p className="text-muted-foreground text-sm text-balance">
					Não foi possível abrir o emoji.gg. Veja se a internet está
					funcionando.
				</p>
				<Button variant="outline" size="sm" onClick={() => void load()}>
					Tentar de novo
				</Button>
			</div>
		);
	}

	if (!emojis) {
		return (
			<div className="flex items-center justify-center py-8">
				<Spinner className="text-muted-foreground size-6" />
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-3 pb-4">
			<Select
				value={category === null ? ALL : String(category)}
				onValueChange={(value) =>
					setCategory(value === ALL ? null : Number(value))
				}
			>
				<SelectTrigger className="w-full" aria-label="Categoria">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={ALL}>Todas as categorias</SelectItem>
					{Object.entries(EMOJI_CATEGORIES).map(([id, label]) => (
						<SelectItem key={id} value={id}>
							{label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
			<div className="flex items-center justify-between gap-2">
				<Label htmlFor="emoji-gg-free" className="text-xs">
					Livres para vídeo com ganhos
				</Label>
				<Switch
					id="emoji-gg-free"
					checked={isFreeOnly}
					onCheckedChange={setIsFreeOnly}
				/>
			</div>
			<p className="text-muted-foreground text-xs">
				{found.length === 1 ? "1 emoji" : `${found.length} emojis`} do emoji.gg,
				enviados por usuários. Personagens e marcas podem ter outro dono.
			</p>
			<EmojiGrid
				// Back to the first page when what is shown changes
				key={`${query}|${category}|${isFreeOnly}`}
				emojis={found}
			/>
		</div>
	);
}

function EmojiGrid({ emojis }: { emojis: Emoji[] }) {
	const [count, setCount] = useState(PAGE_SIZE);

	if (emojis.length === 0) {
		return (
			<p className="text-muted-foreground py-6 text-center text-sm text-balance">
				Nenhum emoji encontrado. Os nomes no site são em inglês.
			</p>
		);
	}

	return (
		<>
			<div className="grid grid-cols-[repeat(auto-fill,minmax(80px,1fr))] gap-2">
				{emojis.slice(0, count).map((emoji) => (
					<EmojiCard key={emoji.id} emoji={emoji} />
				))}
			</div>
			{emojis.length > count && (
				<Button
					variant="outline"
					size="sm"
					onClick={() => setCount(count + PAGE_SIZE)}
				>
					Mostrar mais
				</Button>
			)}
		</>
	);
}

function EmojiCard({ emoji }: { emoji: Emoji }) {
	const addingId = useEmojiGgStore((state) => state.addingId);
	const add = useEmojiGgStore((state) => state.add);
	const [isBroken, setIsBroken] = useState(false);
	const license = LICENSE_LABELS[emoji.license];

	// Some are in the list but no longer on the site
	if (isBroken) return null;

	return (
		<button
			type="button"
			onClick={() => void add(emoji)}
			disabled={addingId !== null}
			aria-label={`Adicionar ${emoji.title}`}
			title={`${emoji.title}\nAutor: ${emoji.author || "não informado"}\nLicença: ${license.text}`}
			className="bg-accent hover:ring-primary focus-visible:ring-primary flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-sm p-2 outline-hidden hover:ring-1 focus-visible:ring-2"
		>
			<span className="flex h-14 w-full items-center justify-center">
				{addingId === emoji.id ? (
					<Spinner className="size-5" />
				) : (
					// biome-ignore lint/performance/noImgElement: nothing to optimise in the desktop app
					<img
						src={emoji.image}
						alt=""
						loading="lazy"
						referrerPolicy="no-referrer"
						className="max-h-full max-w-full object-contain"
						onError={() => setIsBroken(true)}
					/>
				)}
			</span>
			<span className="w-full truncate text-center text-xs">
				{emoji.title}
			</span>
			<span
				className={cn(
					"text-[10px]",
					isFreeToEarn({ emoji }) ? "text-primary" : "text-muted-foreground",
				)}
			>
				{license.short}
			</span>
		</button>
	);
}
