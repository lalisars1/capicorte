import type { Emoji, EmojiLicense } from "./api";

export const EMOJI_CATEGORIES: Record<number, string> = {
	1: "Originais",
	2: "TV e filmes",
	3: "Memes",
	4: "Anime",
	5: "Famosos",
	6: "Blobs",
	7: "Pensando",
	10: "Jogos",
	11: "Letras",
	12: "Outros",
	13: "Pepe",
	14: "Logos",
};

export const LICENSE_LABELS: Record<
	EmojiLicense,
	{ short: string; text: string }
> = {
	basic: { short: "Básica", text: "Não pode em vídeo com ganhos" },
	"cc-by": { short: "CC BY", text: "Livre, com crédito ao autor" },
	wtfpl: { short: "Livre", text: "Livre, sem precisar de crédito" },
	unknown: { short: "Sem licença", text: "O site não informa a licença" },
};

export function isFreeToEarn({ emoji }: { emoji: Emoji }): boolean {
	return emoji.license === "cc-by" || emoji.license === "wtfpl";
}

/** The names on the site are in English. */
const TRANSLATIONS: Record<string, string[]> = {
	amor: ["love", "heart"],
	bravo: ["angry", "mad", "rage"],
	cachorro: ["dog", "doge"],
	chorando: ["cry", "sob"],
	choro: ["cry", "sob"],
	coracao: ["heart"],
	danca: ["dance"],
	dinheiro: ["money", "cash"],
	estrela: ["star"],
	fantasma: ["ghost"],
	feliz: ["happy", "smile"],
	fogo: ["fire", "flame"],
	gato: ["cat", "kitty"],
	mao: ["hand"],
	medo: ["scared", "fear"],
	morto: ["dead"],
	olho: ["eye"],
	olhos: ["eyes"],
	palmas: ["clap"],
	pato: ["duck"],
	pensando: ["think"],
	raiva: ["angry", "mad", "rage"],
	rei: ["king"],
	rindo: ["laugh", "lol", "lmao"],
	risada: ["laugh", "lol", "lmao"],
	sapo: ["frog", "pepe"],
	triste: ["sad"],
};

function normalize(text: string): string {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function filterEmojis({
	emojis,
	query,
	category,
	isFreeOnly,
}: {
	emojis: Emoji[];
	query: string;
	/** Null for every one. */
	category: number | null;
	isFreeOnly: boolean;
}): Emoji[] {
	const words = normalize(query)
		.split(/\s+/)
		.filter(Boolean)
		.map((word) => [word, ...(TRANSLATIONS[word] ?? [])]);
	return emojis.filter((emoji) => {
		if (category !== null && emoji.category !== category) return false;
		if (isFreeOnly && !isFreeToEarn({ emoji })) return false;
		const title = normalize(emoji.title);
		return words.every((options) =>
			options.some((option) => title.includes(option)),
		);
	});
}

export function getCredit({ emoji }: { emoji: Emoji }): string {
	const page = `https://emoji.gg/emoji/${encodeURIComponent(emoji.slug)}`;
	return `"${emoji.title}" por ${emoji.author || "autor não informado"} (${page}), licença CC BY 4.0`;
}
