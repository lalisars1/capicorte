import { buildStickerId, parseStickerId } from "../sticker-id";
import type { StickerItem, StickerProvider } from "../types";
import { foldText } from "@/utils/string";

interface Drawing {
	name: string;
	keywords: string;
	/** Drawn on a 512 x 512 canvas. */
	svg: string;
}

const INK = "#1b1b1f";
const OUTLINE = `stroke="${INK}" stroke-width="16" stroke-linejoin="round" stroke-linecap="round"`;
const EYES = `<g fill="${INK}"><circle cx="190" cy="235" r="20"/><circle cx="322" cy="235" r="20"/></g>`;
const SMILE = `<path d="M190 300q66 70 132 0" fill="none" ${OUTLINE}/>`;

/** A spiky or wavy badge around the centre. */
function burst({
	points,
	inner,
	outer,
}: {
	points: number;
	inner: number;
	outer: number;
}): string {
	return Array.from({ length: points * 2 }, (_, i) => {
		const radius = i % 2 === 0 ? outer : inner;
		const angle = (Math.PI * i) / points - Math.PI / 2;
		return `${(256 + radius * Math.cos(angle)).toFixed(1)},${(256 + radius * Math.sin(angle)).toFixed(1)}`;
	}).join(" ");
}

function label({
	text,
	fill,
	size,
	y = 256,
}: {
	text: string;
	fill: string;
	size: number;
	y?: number;
}): string {
	return `<text x="256" y="${y}" text-anchor="middle" dominant-baseline="central" font-family="Impact, Arial Black, sans-serif" font-size="${size}" fill="${fill}" stroke="${INK}" stroke-width="18" stroke-linejoin="round" paint-order="stroke">${text}</text>`;
}

function badge({
	text,
	size,
	fill,
	color = "#fff",
}: {
	text: string;
	size: number;
	fill: string;
	color?: string;
}): string {
	return `<polygon points="${burst({ points: 14, inner: 185, outer: 240 })}" fill="${fill}" ${OUTLINE}/><g transform="rotate(-10 256 256)">${label({ text, fill: color, size })}</g>`;
}

function bubble({ text, size }: { text: string; size: number }): string {
	return `<path d="M96 80h320a56 56 0 0 1 56 56v160a56 56 0 0 1-56 56H240l-96 88 16-88H96a56 56 0 0 1-56-56V136a56 56 0 0 1 56-56z" fill="#fff" ${OUTLINE}/><text x="256" y="220" text-anchor="middle" dominant-baseline="central" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="${size}" fill="${INK}">${text}</text>`;
}

const HEART =
	"M256 446C92 330 48 250 48 176c0-64 48-112 108-112 42 0 78 22 100 60 22-38 58-60 100-60 60 0 108 48 108 112 0 74-44 154-208 270z";
const FLAME =
	"M262 36c18 84 126 132 126 270 0 94-60 160-134 160s-134-62-134-150c0-66 36-106 60-150 14 26 22 44 40 58 24-52 42-104 42-188z";

const DRAWINGS: Record<string, Drawing> = {
	"fun-wow": {
		name: "Uau",
		keywords: "wow uau surprise",
		svg: badge({ text: "WOW!", size: 130, fill: "#ff3d6e" }),
	},
	"fun-lol": {
		name: "Kkk (LOL)",
		keywords: "lol kkk haha laugh",
		svg: badge({ text: "LOL", size: 160, fill: "#7c4dff" }),
	},
	"fun-omg": {
		name: "Meu Deus (OMG)",
		keywords: "omg surprise",
		svg: badge({ text: "OMG", size: 145, fill: "#00b8d9" }),
	},
	"fun-new": {
		name: "Novo",
		keywords: "new novo",
		svg: badge({ text: "NEW", size: 145, fill: "#ff8a00" }),
	},
	"fun-top": {
		name: "Top",
		keywords: "top best melhor",
		svg: badge({ text: "TOP", size: 150, fill: "#1fbf64" }),
	},
	"fun-boom": {
		name: "Bum",
		keywords: "boom explosion explosao",
		svg: `<polygon points="${burst({ points: 11, inner: 140, outer: 246 })}" fill="#ffd31a" ${OUTLINE}/>${label({ text: "BOOM", size: 120, fill: "#ff3b30" })}`,
	},
	"fun-hi": {
		name: "Balão de oi",
		keywords: "hi bubble oi hello speech",
		svg: bubble({ text: "Hi!", size: 130 }),
	},
	"fun-what": {
		name: "Balão de dúvida",
		keywords: "question bubble what que duvida speech",
		svg: bubble({ text: "?!", size: 170 }),
	},
	"fun-haha": {
		name: "Balão de haha",
		keywords: "haha bubble kkk laugh speech",
		svg: bubble({ text: "haha", size: 120 }),
	},
	"fun-smile": {
		name: "Sorriso",
		keywords: "smile happy feliz face",
		svg: `<circle cx="256" cy="256" r="200" fill="#ffd31a" ${OUTLINE}/>${EYES}${SMILE}`,
	},
	"fun-cool": {
		name: "Descolado",
		keywords: "cool sunglasses oculos face",
		svg: `<circle cx="256" cy="256" r="200" fill="#ffd31a" ${OUTLINE}/><path d="M92 190h328l-16 66a52 52 0 0 1-52 40h-20a52 52 0 0 1-50-36l-12-36h-28l-12 36a52 52 0 0 1-50 36h-20a52 52 0 0 1-52-40z" fill="${INK}"/><path d="M140 212l34 0-22 40zM310 212l34 0-22 40z" fill="#fff" opacity=".6"/><path d="M200 346q66 40 124-14" fill="none" ${OUTLINE}/>`,
	},
	"fun-love": {
		name: "Apaixonado",
		keywords: "in love heart eyes apaixonado amor face",
		svg: `<circle cx="256" cy="256" r="200" fill="#ffd31a" ${OUTLINE}/><g fill="#ff3d6e"><path transform="translate(116 150) scale(.26)" d="${HEART}"/><path transform="translate(262 150) scale(.26)" d="${HEART}"/></g><path d="M176 310h160q-10 86-80 86t-80-86z" fill="${INK}"/>`,
	},
	"fun-ghost": {
		name: "Fantasma",
		keywords: "ghost fantasma halloween",
		svg: `<path d="M96 450V230a160 160 0 0 1 320 0v220l-54-44-54 44-52-44-52 44-54-44z" fill="#fff" ${OUTLINE}/>${EYES}<ellipse cx="256" cy="310" rx="24" ry="32" fill="${INK}"/><g fill="#ff9db5"><circle cx="150" cy="286" r="18"/><circle cx="362" cy="286" r="18"/></g>`,
	},
	"fun-cat": {
		name: "Gato",
		keywords: "cat gato animal pet",
		svg: `<path d="M84 60l96 62q76-26 152 0l96-62v210q0 172-172 172T84 270z" fill="#ff9f43" ${OUTLINE}/><path d="M112 112l46 32-46 38zM400 112l-46 32 46 38z" fill="#ffc9a0"/>${EYES}<path d="M236 290h40l-20 24z" fill="#ff5c7a"/><path d="M256 314q-6 34-44 30M256 314q6 34 44 30M52 280l78 14M52 344l80-10M460 280l-78 14M460 344l-80-10" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>`,
	},
	"fun-heart": {
		name: "Coração",
		keywords: "heart love amor coracao",
		svg: `<path d="${HEART}" fill="#ff3d6e" ${OUTLINE}/><path d="M112 176q4-46 48-52" fill="none" stroke="#fff" stroke-width="20" stroke-linecap="round" opacity=".8"/>`,
	},
	"fun-fire": {
		name: "Fogo",
		keywords: "fire fogo hot flame",
		svg: `<path d="${FLAME}" fill="#ff5a1f" ${OUTLINE}/><path transform="translate(118 232) scale(.52)" d="${FLAME}" fill="#ffd31a"/>`,
	},
	"fun-lightning": {
		name: "Raio",
		keywords: "lightning raio energy bolt",
		svg: `<path d="M300 34L100 290h124l-28 188 216-270H286z" fill="#ffd31a" ${OUTLINE}/>`,
	},
	"fun-star": {
		name: "Estrela",
		keywords: "shiny star estrela favorite",
		svg: `<polygon points="${burst({ points: 5, inner: 104, outer: 226 })}" fill="#ffc107" ${OUTLINE}/>${EYES.replaceAll('r="20"', 'r="15"').replace('cx="190"', 'cx="216"').replace('cx="322"', 'cx="296"')}<path d="M222 290q34 34 68 0" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round"/>`,
	},
	"fun-crown": {
		name: "Coroa",
		keywords: "crown coroa king queen rei",
		svg: `<path d="M64 390L40 150l116 90L256 84l100 156 116-90-24 240z" fill="#ffc107" ${OUTLINE}/><g fill="#ff3d6e"><circle cx="256" cy="322" r="24"/></g><g fill="#00b8d9"><circle cx="150" cy="330" r="17"/><circle cx="362" cy="330" r="17"/></g>`,
	},
	"fun-rocket": {
		name: "Foguete",
		keywords: "rocket foguete space launch",
		svg: `<g transform="rotate(40 256 256)"><path d="M216 400q40 90 80 0z" fill="#ff8a00" ${OUTLINE}/><path d="M176 260l-70 90v60l80-40zM336 260l70 90v60l-80-40z" fill="#ff3d6e" ${OUTLINE}/><path d="M256 30q104 110 80 370H176Q152 140 256 30z" fill="#f4f6fb" ${OUTLINE}/><circle cx="256" cy="200" r="40" fill="#35b8ff" ${OUTLINE}/></g>`,
	},
	"fun-rainbow": {
		name: "Arco-íris",
		keywords: "rainbow arco-iris color",
		svg: `<g fill="none" stroke-width="34"><path d="M56 370a200 200 0 0 1 400 0" stroke="#ff4757"/><path d="M90 370a166 166 0 0 1 332 0" stroke="#ffa502"/><path d="M124 370a132 132 0 0 1 264 0" stroke="#2ed573"/><path d="M158 370a98 98 0 0 1 196 0" stroke="#3a86ff"/></g><g fill="#fff" ${OUTLINE}><path d="M60 424a42 42 0 0 1 0-84 52 52 0 0 1 96 6 40 40 0 0 1 0 78zM356 424a42 42 0 0 1 0-84 52 52 0 0 1 96 6 40 40 0 0 1 0 78z"/></g>`,
	},
	"fun-arrow": {
		name: "Olha aqui",
		keywords: "look here seta arrow point",
		svg: `<path d="M70 120q250-40 270 190h84L300 456 172 310h84q-10-130-176-110z" fill="#ff3b30" ${OUTLINE}/>`,
	},
	"fun-circle": {
		name: "Círculo de destaque",
		keywords: "marker circle circulo highlight destaque",
		svg: `<path d="M300 76C160 50 46 140 50 262c4 116 120 176 236 166 116-10 186-90 174-190C446 120 330 60 196 92" fill="none" stroke="#ff3b30" stroke-width="26" stroke-linecap="round"/>`,
	},
	"fun-like": {
		name: "Curtir",
		keywords: "like curtir thumbs up joinha",
		svg: `<circle cx="256" cy="256" r="216" fill="#2f80ff" ${OUTLINE}/><path d="M142 236h52v144h-52zM210 240l54-120q46 2 38 56l-8 40h70q36 4 30 40l-20 96q-8 28-38 28H210z" fill="#fff"/>`,
	},
	"fun-check": {
		name: "Certo",
		keywords: "check certo ok yes sim",
		svg: `<circle cx="256" cy="256" r="216" fill="#1fbf64" ${OUTLINE}/><path d="M150 264l74 74 142-156" fill="none" stroke="#fff" stroke-width="48" stroke-linecap="round" stroke-linejoin="round"/>`,
	},
	"fun-wrong": {
		name: "Errado",
		keywords: "wrong errado no nao x",
		svg: `<circle cx="256" cy="256" r="216" fill="#ff3b30" ${OUTLINE}/><path d="M176 176l160 160M336 176L176 336" fill="none" stroke="#fff" stroke-width="48" stroke-linecap="round"/>`,
	},
};

/** The key is part of saved projects and must not change. */
const EMOJI: [emoji: string, key: string, name: string, keywords: string][] = [
	["😂", "tears-of-joy", "Chorando de rir", "tears of joy kkk laugh rindo"],
	["🤣", "rolling", "Rolando de rir", "rolling kkk laugh rindo"],
	["😍", "heart-eyes", "Olhos de coração", "heart eyes love amor"],
	["😭", "crying", "Chorando", "crying chorando sad triste"],
	["😱", "scream", "Grito", "scream susto scared"],
	["😎", "sunglasses", "Óculos escuros", "sunglasses cool oculos"],
	["🤔", "thinking", "Pensando", "thinking pensando hmm"],
	["😡", "angry", "Bravo", "angry raiva bravo"],
	["🥳", "party-face", "Festeiro", "party face festa birthday"],
	["🤯", "mind-blown", "Mente explodindo", "mind blown explodindo"],
	["😴", "sleeping", "Dormindo", "sleeping dormindo sono"],
	["🤡", "clown", "Palhaço", "clown palhaco"],
	["💀", "skull", "Caveira", "skull caveira dead"],
	["👽", "alien", "Alienígena", "alien et space"],
	["🤖", "robot", "Robô", "robot robo"],
	["💩", "poop", "Cocô", "poop coco"],
	["👏", "clapping", "Palmas", "clapping palmas"],
	["🙏", "please", "Por favor", "please obrigado thanks"],
	["💪", "strong", "Forte", "strong forte muscle"],
	["👀", "eyes", "Olhos", "eyes olhos look"],
	["👉", "pointing-right", "Apontando para a direita", "pointing right seta apontando"],
	["👇", "pointing-down", "Apontando para baixo", "pointing down seta apontando"],
	["💯", "hundred", "Cem", "hundred cem top"],
	["✨", "sparkles", "Brilhos", "sparkles brilho"],
	["🎉", "party-popper", "Festa", "party popper festa"],
	["🎂", "cake", "Bolo", "cake bolo aniversario birthday"],
	["🎁", "gift", "Presente", "gift presente"],
	["🎮", "video-game", "Videogame", "video game jogo gamer"],
	["🎵", "music-note", "Nota musical", "music note musica"],
	["🎬", "clapper", "Claquete", "clapper filme movie"],
	["🏆", "trophy", "Troféu", "trophy trofeu win"],
	["⚽", "soccer-ball", "Bola de futebol", "soccer ball futebol bola"],
	["💸", "flying-money", "Dinheiro voando", "flying money dinheiro"],
	["💡", "idea", "Ideia", "idea ideia lampada"],
	["📸", "camera", "Câmera", "camera foto"],
	["🚨", "alert", "Alerta", "alert alerta siren"],
	["⏰", "alarm-clock", "Despertador", "alarm clock relogio time"],
	["🍕", "pizza", "Pizza", "pizza food comida"],
	["🍔", "burger", "Hambúrguer", "burger hamburguer food comida"],
	["☕", "coffee", "Café", "coffee cafe"],
	["🐶", "dog", "Cachorro", "dog cachorro pet"],
	["🐸", "frog", "Sapo", "frog sapo"],
	["🦄", "unicorn", "Unicórnio", "unicorn unicornio"],
	["🐢", "turtle", "Tartaruga", "turtle tartaruga slow"],
	["🌴", "palm-tree", "Palmeira", "palm tree praia beach"],
	["🌙", "moon", "Lua", "moon lua night"],
	["🌎", "earth", "Terra", "earth mundo world"],
	["🎄", "christmas-tree", "Árvore de Natal", "christmas tree natal"],
];

function toDataUrl({ content }: { content: string }): string {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">${content}</svg>`;
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function createStaticProvider({
	id,
	entries,
}: {
	id: string;
	entries: { key: string; name: string; keywords: string; svg: string }[];
}): StickerProvider {
	const items = entries.map((entry) => {
		const item: StickerItem = {
			id: buildStickerId({ providerId: id, providerValue: entry.key }),
			provider: id,
			name: entry.name,
			previewUrl: toDataUrl({ content: entry.svg }),
			metadata: {},
		};
		return {
			item,
			key: entry.key,
			text: foldText({ string: `${entry.name} ${entry.keywords}` }),
		};
	});
	const urls = new Map(items.map(({ key, item }) => [key, item.previewUrl]));

	return {
		id,
		async search({ query, options }) {
			const words = foldText({ string: query }).split(/\s+/);
			const matches = items.filter(({ text }) =>
				words.every((word) => text.includes(word)),
			);
			const limit = options?.limit ?? matches.length;
			return {
				items: matches.slice(0, limit).map(({ item }) => item),
				total: matches.length,
				hasMore: matches.length > limit,
			};
		},
		async browse({ options }) {
			const limit = options?.limit ?? items.length;
			const start = (Math.max(1, options?.page ?? 1) - 1) * limit;
			return {
				sections: [
					{
						id: "all",
						items: items.slice(start, start + limit).map(({ item }) => item),
						hasMore: start + limit < items.length,
						layout: "grid",
					},
				],
			};
		},
		resolveUrl({ stickerId }) {
			const { providerValue } = parseStickerId({ stickerId });
			const url = urls.get(providerValue);
			if (!url) throw new Error(`Adesivo desconhecido: ${stickerId}`);
			return url;
		},
	};
}

/** Drawings made for this app. */
export const funProvider = createStaticProvider({
	id: "fun",
	entries: Object.entries(DRAWINGS).map(([key, drawing]) => ({
		key,
		...drawing,
	})),
});

/** Uses the emoji font of the operating system. */
export const emojiProvider = createStaticProvider({
	id: "emoji",
	entries: EMOJI.map(([emoji, key, name, keywords]) => ({
		key: `emoji-${key}`,
		name,
		keywords,
		svg: `<text x="256" y="276" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif" font-size="370">${emoji}</text>`,
	})),
});
