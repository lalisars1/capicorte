import type { ParamValues } from "@/params";

export interface TextPreset {
	id: string;
	name: string;
	params: ParamValues;
}

const PRESET_CONTENT = "Seu texto";

const preset = (id: string, name: string, params: ParamValues): TextPreset => ({
	id,
	name,
	params: { content: PRESET_CONTENT, ...params },
});

const bold = { fontWeight: "bold" };
const outline = {
	...bold,
	"stroke.enabled": true,
	"stroke.color": "#000000",
	"stroke.width": 7,
};
const softShadow = {
	"shadow.type": "soft",
	"shadow.color": "#000000",
	"shadow.x": 3,
	"shadow.y": 5,
	"shadow.blur": 14,
};
const box = {
	"background.enabled": true,
	"background.paddingX": 30,
	"background.paddingY": 20,
};

/** Only starting points: every value can be changed in the properties. */
export const TEXT_PRESET_GROUPS: Array<{ name: string; items: TextPreset[] }> = [
	{
		name: "Estilos",
		items: [
			{ id: "plain", name: "Texto padrão", params: { content: "Texto padrão" } },
			preset("outline", "Contorno", outline),
			preset("meme", "Meme", {
				...outline,
				content: "SEU TEXTO",
				fontFamily: "Impact",
				fontWeight: "normal",
				"stroke.width": 8,
			}),
			preset("shadow", "Sombra suave", { ...bold, ...softShadow }),
			preset("neon-blue", "Neon azul", {
				...bold,
				color: "#e8fbff",
				"glow.enabled": true,
				"glow.color": "#00b7ff",
				"glow.size": 45,
			}),
			preset("neon-pink", "Neon rosa", {
				...bold,
				color: "#fff0f8",
				"glow.enabled": true,
				"glow.color": "#ff1f9c",
				"glow.size": 45,
			}),
			preset("hollow", "Vazado", {
				...bold,
				"stroke.enabled": true,
				"stroke.color": "#ffffff",
				"stroke.width": 4,
				"fill.enabled": false,
			}),
			preset("gold", "Dourado", {
				...bold,
				fontFamily: "Georgia",
				color: "#fff3b0",
				"gradient.enabled": true,
				"gradient.color": "#d18a00",
				"stroke.enabled": true,
				"stroke.color": "#4a2c00",
				"stroke.width": 4,
				...softShadow,
			}),
			preset("sunset", "Pôr do sol", {
				...bold,
				color: "#ffd84d",
				"gradient.enabled": true,
				"gradient.color": "#ff2e7e",
			}),
			preset("ice", "Gelo", {
				...bold,
				color: "#ffffff",
				"gradient.enabled": true,
				"gradient.color": "#39b6ff",
				"stroke.enabled": true,
				"stroke.color": "#0b3d78",
				"stroke.width": 6,
			}),
			preset("solid", "3D", {
				...bold,
				color: "#ffffff",
				"shadow.type": "solid",
				"shadow.color": "#e11d48",
				"shadow.x": 9,
				"shadow.y": 9,
			}),
			preset("comic", "Quadrinhos", {
				...outline,
				content: "SEU TEXTO!",
				fontFamily: "Comic Sans MS",
				color: "#ffe600",
				"shadow.type": "solid",
				"shadow.color": "#000000",
				"shadow.x": 10,
				"shadow.y": 10,
			}),
			preset("label", "Etiqueta", {
				...bold,
				...box,
				color: "#111111",
				"background.color": "#ffd400",
				"background.cornerRadius": 20,
			}),
			preset("caption", "Legenda", {
				...box,
				...bold,
				fontSize: 8,
				"background.color": "#000000",
				"background.cornerRadius": 30,
			}),
		],
	},
	{
		name: "Entradas",
		items: [
			preset("typewriter", "Máquina de escrever", {
				...bold,
				fontFamily: "Courier New",
				"animation.in": "typewriter",
				"animation.inDuration": 1.2,
			}),
			preset("rise", "Subir", {
				...bold,
				"animation.in": "rise",
				"animation.out": "fade",
			}),
			preset("drop", "Cair e quicar", {
				...outline,
				color: "#7dff5c",
				"animation.in": "drop",
				"animation.inDuration": 1.3,
				"animation.out": "fade",
			}),
			preset("pop", "Estourar", {
				...outline,
				color: "#ff8ad8",
				"animation.in": "pop",
				"animation.inDuration": 0.9,
				"animation.out": "pop",
			}),
			preset("words", "Palavra por palavra", {
				...outline,
				content: "Uma palavra por vez",
				"animation.in": "words",
				"animation.inDuration": 1.4,
			}),
			preset("reveal", "Revelar", {
				...bold,
				"animation.in": "reveal",
				"animation.out": "reveal",
			}),
			preset("slide", "Deslizar", {
				...bold,
				...softShadow,
				"animation.in": "slide",
				"animation.out": "slide",
			}),
			preset("blur", "Foco", {
				...bold,
				"animation.in": "blur",
				"animation.inDuration": 1.2,
				"animation.out": "blur",
			}),
			preset("zoom", "Impacto", {
				...bold,
				content: "IMPACTO",
				fontFamily: "Impact",
				fontWeight: "normal",
				color: "#ff3b30",
				"animation.in": "zoom",
				"animation.inDuration": 0.4,
			}),
			preset("flip", "Virar", {
				...bold,
				color: "#a5f3fc",
				"animation.in": "flip",
				"animation.out": "flip",
			}),
			preset("spin", "Girar", {
				...bold,
				color: "#fdba74",
				"animation.in": "spin",
				"animation.out": "spin",
			}),
			preset("scramble", "Embaralhar", {
				...bold,
				content: "DECIFRADO",
				fontFamily: "Courier New",
				color: "#4ade80",
				"animation.in": "scramble",
				"animation.inDuration": 1.5,
			}),
		],
	},
	{
		name: "Em movimento",
		items: [
			preset("wave", "Onda", {
				...bold,
				color: "#67e8f9",
				"animation.loop": "wave",
			}),
			preset("jump", "Pular", {
				...outline,
				color: "#fde047",
				"animation.loop": "jump",
			}),
			preset("float", "Flutuar", {
				...bold,
				...softShadow,
				"animation.in": "fade",
				"animation.loop": "float",
				"animation.out": "fade",
			}),
			preset("pulse", "Pulsar", {
				...outline,
				color: "#ff5c7a",
				"animation.loop": "pulse",
			}),
			preset("swing", "Balançar", {
				...bold,
				...box,
				color: "#ffffff",
				"background.color": "#7c3aed",
				"background.cornerRadius": 30,
				"animation.loop": "swing",
			}),
			preset("shake", "Tremer", {
				...outline,
				content: "SUSTO!",
				color: "#ff3b30",
				"animation.loop": "shake",
			}),
			preset("flicker", "Neon piscando", {
				...bold,
				color: "#f5f0ff",
				"glow.enabled": true,
				"glow.color": "#a855f7",
				"glow.size": 50,
				"animation.loop": "flicker",
			}),
			preset("glitch", "Falha digital", {
				...bold,
				content: "GLITCH",
				"animation.loop": "glitch",
			}),
			preset("rainbow", "Arco-íris", {
				...outline,
				"animation.loop": "rainbow",
			}),
			preset("highlight", "Karaokê", {
				...outline,
				content: "Cada palavra acende",
				"animation.loop": "highlight",
			}),
		],
	},
];
