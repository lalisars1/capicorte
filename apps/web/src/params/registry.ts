import type {
	ParamDefinition,
	ParamValue,
	ParamValues,
} from "@/params";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import type { BlendMode } from "@/rendering";
import type {
	ElementType,
	TimelineElement,
} from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "@/timeline/audio-constants";
import {
	CORNER_RADIUS_MAX,
	CORNER_RADIUS_MIN,
} from "@/text/background";

export type ElementParamDefinition<TKey extends string = string> =
	ParamDefinition<TKey> & {
		read?: ({ element }: { element: TimelineElement }) => ParamValue | null;
		write?: ({
			element,
			value,
		}: {
			element: TimelineElement;
			value: ParamValue;
		}) => TimelineElement;
	};

export function buildDefaultParamValues(
	params: readonly ParamDefinition[],
): ParamValues {
	const values: ParamValues = {};
	for (const param of params) {
		values[param.key] = param.default;
	}
	return values;
}

export class DefinitionRegistry<TKey extends string, TDefinition> {
	private definitions = new Map<TKey, TDefinition>();
	private entityName: string;

	constructor(entityName: string) {
		this.entityName = entityName;
	}

	register({
		key,
		definition,
	}: {
		key: TKey;
		definition: TDefinition;
	}): void {
		this.definitions.set(key, definition);
	}

	has(key: TKey): boolean {
		return this.definitions.has(key);
	}

	get(key: TKey): TDefinition {
		const def = this.definitions.get(key);
		if (!def) {
			throw new Error(`Unknown ${this.entityName}: ${key}`);
		}
		return def;
	}

	getAll(): TDefinition[] {
		return Array.from(this.definitions.values());
	}
}

const BLEND_MODE_OPTIONS: Array<{ value: BlendMode; label: string }> = [
	{ value: "normal", label: "Normal" },
	{ value: "darken", label: "Escurecer" },
	{ value: "multiply", label: "Multiplicação" },
	{ value: "color-burn", label: "Superexposição de cores" },
	{ value: "lighten", label: "Clarear" },
	{ value: "screen", label: "Divisão" },
	{ value: "plus-lighter", label: "Adição" },
	{ value: "color-dodge", label: "Subexposição de cores" },
	{ value: "overlay", label: "Sobrepor" },
	{ value: "soft-light", label: "Luz suave" },
	{ value: "hard-light", label: "Luz direta" },
	{ value: "difference", label: "Diferença" },
	{ value: "exclusion", label: "Exclusão" },
	{ value: "hue", label: "Matiz" },
	{ value: "saturation", label: "Saturação" },
	{ value: "color", label: "Cor" },
	{ value: "luminosity", label: "Luminosidade" },
];

const visualElementParams: ElementParamDefinition[] = [
	{
		key: "transform.positionX",
		label: "Posição X",
		type: "number",
		default: DEFAULTS.element.transform.position.x,
		min: -100_000,
		step: 1,
	},
	{
		key: "transform.positionY",
		label: "Posição Y",
		type: "number",
		default: DEFAULTS.element.transform.position.y,
		min: -100_000,
		step: 1,
	},
	{
		key: "transform.scaleX",
		label: "Escala X",
		type: "number",
		default: DEFAULTS.element.transform.scaleX,
		min: MIN_TRANSFORM_SCALE,
		step: 0.01,
	},
	{
		key: "transform.scaleY",
		label: "Escala Y",
		type: "number",
		default: DEFAULTS.element.transform.scaleY,
		min: MIN_TRANSFORM_SCALE,
		step: 0.01,
	},
	{
		key: "transform.rotate",
		label: "Rotação",
		type: "number",
		default: DEFAULTS.element.transform.rotate,
		min: -360,
		max: 360,
		step: 1,
	},
	{
		key: "opacity",
		label: "Opacidade",
		type: "number",
		default: DEFAULTS.element.opacity,
		min: 0,
		max: 1,
		step: 0.01,
	},
	{
		key: "blendMode",
		label: "Modo de mesclagem",
		type: "select",
		default: DEFAULTS.element.blendMode,
		keyframable: false,
		options: BLEND_MODE_OPTIONS,
	},
];

const audioElementParams: ElementParamDefinition[] = [
	{
		key: "volume",
		label: "Volume",
		type: "number",
		default: DEFAULTS.element.volume,
		min: VOLUME_DB_MIN,
		max: VOLUME_DB_MAX,
		step: 0.01,
	},
	{
		key: "muted",
		label: "Sem som",
		type: "boolean",
		default: false,
		keyframable: false,
	},
];

const soundElementParams: ElementParamDefinition[] = [
	{
		key: "fade.in",
		label: "Surgir aos poucos: fade in (s)",
		type: "number",
		default: 0,
		min: 0,
		max: 10,
		step: 0.1,
		keyframable: false,
	},
	{
		key: "fade.out",
		label: "Sumir aos poucos: fade out (s)",
		type: "number",
		default: 0,
		min: 0,
		max: 10,
		step: 0.1,
		keyframable: false,
	},
	{
		key: "sound.denoise",
		label: "Remover ruído",
		type: "select",
		default: "none",
		options: [
			{ value: "none", label: "Não remover" },
			{ value: "steady", label: "Chiado e ventilador" },
			{ value: "voice", label: "Deixar só a voz (IA)" },
		],
		keyframable: false,
	},
	{
		key: "sound.denoiseAmount",
		label: "Força da limpeza (%)",
		type: "number",
		default: 80,
		min: 0,
		max: 100,
		step: 5,
		dependencies: [{ param: "sound.denoise", notEquals: "none" }],
		keyframable: false,
	},
	{
		key: "sound.voice",
		label: "Destacar a voz (%)",
		type: "number",
		default: 0,
		min: 0,
		max: 100,
		step: 5,
		keyframable: false,
	},
	{
		key: "sound.normalize",
		label: "Corrigir volume baixo",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	{
		key: "sound.bass",
		label: "Graves (dB)",
		type: "number",
		default: 0,
		min: -15,
		max: 15,
		step: 0.5,
		keyframable: false,
	},
	{
		key: "sound.treble",
		label: "Agudos (dB)",
		type: "number",
		default: 0,
		min: -15,
		max: 15,
		step: 0.5,
		keyframable: false,
	},
	{
		key: "sound.pitch",
		label: "Tom: mais grosso ou mais fino",
		type: "number",
		default: 0,
		min: -12,
		max: 12,
		step: 1,
		keyframable: false,
	},
	{
		key: "sound.effect",
		label: "Efeito",
		type: "select",
		default: "none",
		options: [
			{ value: "none", label: "Nenhum" },
			{ value: "phone", label: "Telefone" },
			{ value: "radio", label: "Rádio antigo" },
			{ value: "echo", label: "Eco" },
			{ value: "cave", label: "Caverna" },
			{ value: "robot", label: "Robô" },
			{ value: "underwater", label: "Debaixo d'água" },
		],
		keyframable: false,
	},
];

const textElementParams: ElementParamDefinition[] = [
	{
		key: "content",
		label: "Conteúdo",
		type: "text",
		default: "Texto padrão",
		keyframable: false,
	},
	{
		key: "fontFamily",
		label: "Fonte",
		type: "font",
		default: "Arial",
		keyframable: false,
	},
	{
		key: "fontSize",
		label: "Tamanho da fonte",
		type: "number",
		default: 15,
		min: 1,
		step: 1,
	},
	{
		key: "color",
		label: "Cor",
		type: "color",
		default: "#ffffff",
	},
	{
		key: "textAlign",
		label: "Alinhamento",
		type: "select",
		default: "center",
		keyframable: false,
		options: [
			{ value: "left", label: "Esquerda" },
			{ value: "center", label: "Centro" },
			{ value: "right", label: "Direita" },
		],
	},
	{
		key: "fontWeight",
		label: "Peso da fonte",
		type: "select",
		default: "normal",
		keyframable: false,
		options: [
			{ value: "normal", label: "Normal" },
			{ value: "bold", label: "Negrito" },
		],
	},
	{
		key: "fontStyle",
		label: "Estilo da fonte",
		type: "select",
		default: "normal",
		keyframable: false,
		options: [
			{ value: "normal", label: "Normal" },
			{ value: "italic", label: "Itálico" },
		],
	},
	{
		key: "textDecoration",
		label: "Decoração do texto",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", label: "Nenhuma" },
			{ value: "underline", label: "Sublinhado" },
			{ value: "line-through", label: "Tachado" },
		],
	},
	{
		key: "letterSpacing",
		label: "Espaço entre letras",
		type: "number",
		default: DEFAULTS.text.letterSpacing,
		min: -100,
		step: 0.1,
	},
	{
		key: "lineHeight",
		label: "Altura da linha",
		type: "number",
		default: DEFAULTS.text.lineHeight,
		min: 0.1,
		step: 0.1,
	},
	{
		key: "background.enabled",
		label: "Usar fundo",
		type: "boolean",
		default: DEFAULTS.text.background.enabled,
		keyframable: false,
	},
	{
		key: "background.color",
		label: "Cor do fundo",
		type: "color",
		default: DEFAULTS.text.background.color,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.cornerRadius",
		label: "Raio do fundo",
		type: "number",
		default: DEFAULTS.text.background.cornerRadius,
		min: CORNER_RADIUS_MIN,
		max: CORNER_RADIUS_MAX,
		step: 1,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.paddingX",
		label: "Margem do fundo X",
		type: "number",
		default: DEFAULTS.text.background.paddingX,
		min: 0,
		step: 1,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.paddingY",
		label: "Margem do fundo Y",
		type: "number",
		default: DEFAULTS.text.background.paddingY,
		min: 0,
		step: 1,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.offsetX",
		label: "Deslocamento do fundo X",
		type: "number",
		default: DEFAULTS.text.background.offsetX,
		min: -100_000,
		step: 1,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
	{
		key: "background.offsetY",
		label: "Deslocamento do fundo Y",
		type: "number",
		default: DEFAULTS.text.background.offsetY,
		min: -100_000,
		step: 1,
		dependencies: [{ param: "background.enabled", equals: true }],
	},
];

// Sizes are a percentage of the font size
const textStyleParams: ElementParamDefinition[] = [
	{
		key: "gradient.enabled",
		label: "Usar degradê",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	{
		key: "gradient.color",
		label: "Cor de baixo",
		type: "color",
		default: "#ff4d8d",
		keyframable: false,
		dependencies: [{ param: "gradient.enabled", equals: true }],
	},
	{
		key: "stroke.enabled",
		label: "Usar contorno",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	{
		key: "stroke.color",
		label: "Cor do contorno",
		type: "color",
		default: "#000000",
		keyframable: false,
		dependencies: [{ param: "stroke.enabled", equals: true }],
	},
	{
		key: "stroke.width",
		label: "Espessura do contorno",
		type: "number",
		default: 8,
		min: 0,
		max: 50,
		step: 0.5,
		keyframable: false,
		dependencies: [{ param: "stroke.enabled", equals: true }],
	},
	{
		key: "fill.enabled",
		label: "Preencher as letras",
		type: "boolean",
		default: true,
		keyframable: false,
		dependencies: [{ param: "stroke.enabled", equals: true }],
	},
	{
		key: "glow.enabled",
		label: "Usar brilho",
		type: "boolean",
		default: false,
		keyframable: false,
	},
	{
		key: "glow.color",
		label: "Cor do brilho",
		type: "color",
		default: "#00c8ff",
		keyframable: false,
		dependencies: [{ param: "glow.enabled", equals: true }],
	},
	{
		key: "glow.size",
		label: "Tamanho do brilho",
		type: "number",
		default: 35,
		min: 0,
		max: 150,
		step: 1,
		keyframable: false,
		dependencies: [{ param: "glow.enabled", equals: true }],
	},
	{
		key: "shadow.type",
		label: "Sombra",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", label: "Nenhuma" },
			{ value: "soft", label: "Suave" },
			{ value: "solid", label: "Sólida (3D)" },
		],
	},
	{
		key: "shadow.color",
		label: "Cor da sombra",
		type: "color",
		default: "#000000",
		keyframable: false,
		dependencies: [{ param: "shadow.type", notEquals: "none" }],
	},
	{
		key: "shadow.x",
		label: "Sombra para o lado",
		type: "number",
		default: 6,
		min: -100,
		max: 100,
		step: 1,
		keyframable: false,
		dependencies: [{ param: "shadow.type", notEquals: "none" }],
	},
	{
		key: "shadow.y",
		label: "Sombra para baixo",
		type: "number",
		default: 6,
		min: -100,
		max: 100,
		step: 1,
		keyframable: false,
		dependencies: [{ param: "shadow.type", notEquals: "none" }],
	},
	{
		key: "shadow.blur",
		label: "Desfoque da sombra",
		type: "number",
		default: 10,
		min: 0,
		max: 100,
		step: 1,
		keyframable: false,
		dependencies: [{ param: "shadow.type", equals: "soft" }],
	},
];

const textAnimationParams: ElementParamDefinition[] = [
	{
		key: "animation.in",
		label: "Entrada",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", label: "Nenhuma" },
			{ value: "fade", label: "Aparecer aos poucos" },
			{ value: "typewriter", label: "Máquina de escrever" },
			{ value: "rise", label: "Subir" },
			{ value: "drop", label: "Cair e quicar" },
			{ value: "pop", label: "Estourar" },
			{ value: "words", label: "Palavra por palavra" },
			{ value: "slide", label: "Deslizar" },
			{ value: "reveal", label: "Revelar" },
			{ value: "blur", label: "Desfocar" },
			{ value: "zoom", label: "Zoom" },
			{ value: "flip", label: "Virar" },
			{ value: "spin", label: "Girar" },
			{ value: "scramble", label: "Embaralhar" },
		],
	},
	{
		key: "animation.inDuration",
		label: "Duração da entrada (s)",
		type: "number",
		default: 1,
		min: 0.1,
		max: 10,
		step: 0.1,
		keyframable: false,
		dependencies: [{ param: "animation.in", notEquals: "none" }],
	},
	{
		key: "animation.loop",
		label: "Durante o texto",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", label: "Nenhum" },
			{ value: "wave", label: "Onda" },
			{ value: "jump", label: "Pular" },
			{ value: "float", label: "Flutuar" },
			{ value: "pulse", label: "Pulsar" },
			{ value: "swing", label: "Balançar" },
			{ value: "shake", label: "Tremer" },
			{ value: "flicker", label: "Piscar como neon" },
			{ value: "glitch", label: "Falha digital" },
			{ value: "rainbow", label: "Arco-íris" },
			{ value: "highlight", label: "Destacar palavras" },
		],
	},
	{
		key: "animation.speed",
		label: "Velocidade do movimento",
		type: "number",
		default: 1,
		min: 0.1,
		max: 5,
		step: 0.1,
		keyframable: false,
		dependencies: [{ param: "animation.loop", notEquals: "none" }],
	},
	{
		key: "animation.highlightColor",
		label: "Cor do destaque",
		type: "color",
		default: "#ffd400",
		keyframable: false,
		dependencies: [{ param: "animation.loop", equals: "highlight" }],
	},
	{
		key: "animation.out",
		label: "Saída",
		type: "select",
		default: "none",
		keyframable: false,
		options: [
			{ value: "none", label: "Nenhuma" },
			{ value: "fade", label: "Aparecer aos poucos" },
			{ value: "typewriter", label: "Máquina de escrever" },
			{ value: "rise", label: "Subir" },
			{ value: "drop", label: "Cair e quicar" },
			{ value: "pop", label: "Estourar" },
			{ value: "words", label: "Palavra por palavra" },
			{ value: "slide", label: "Deslizar" },
			{ value: "reveal", label: "Revelar" },
			{ value: "blur", label: "Desfocar" },
			{ value: "zoom", label: "Zoom" },
			{ value: "flip", label: "Virar" },
			{ value: "spin", label: "Girar" },
			{ value: "scramble", label: "Embaralhar" },
		],
	},
	{
		key: "animation.outDuration",
		label: "Duração da saída (s)",
		type: "number",
		default: 0.6,
		min: 0.1,
		max: 10,
		step: 0.1,
		keyframable: false,
		dependencies: [{ param: "animation.out", notEquals: "none" }],
	},
];

export const elementParamRegistry = new DefinitionRegistry<
	ElementType,
	readonly ElementParamDefinition[]
>("element params");

elementParamRegistry.register({
	key: "video",
	definition: [
		...visualElementParams,
		...audioElementParams,
		...soundElementParams,
	],
});
elementParamRegistry.register({ key: "image", definition: visualElementParams });
elementParamRegistry.register({
	key: "text",
	definition: [
		...textElementParams,
		...textStyleParams,
		...textAnimationParams,
		...visualElementParams,
	],
});
elementParamRegistry.register({
	key: "sticker",
	definition: visualElementParams,
});
elementParamRegistry.register({
	key: "graphic",
	definition: visualElementParams,
});
elementParamRegistry.register({
	key: "audio",
	definition: [...audioElementParams, ...soundElementParams],
});
elementParamRegistry.register({ key: "effect", definition: [] });

export function getElementParams({
	element,
}: {
	element: TimelineElement;
}): readonly ElementParamDefinition[] {
	return elementParamRegistry.has(element.type)
		? elementParamRegistry.get(element.type)
		: [];
}

export function getBuiltInElementParams({
	type,
}: {
	type: ElementType;
}): readonly ElementParamDefinition[] {
	return elementParamRegistry.has(type) ? elementParamRegistry.get(type) : [];
}

export function getElementParam({
	element,
	key,
}: {
	element: TimelineElement;
	key: string;
}): ElementParamDefinition | null {
	return (
		getElementParams({ element }).find((param) => param.key === key) ?? null
	);
}

export function readElementParamValue({
	element,
	param,
}: {
	element: TimelineElement;
	param: ElementParamDefinition;
}): ParamValue | null {
	if (param.read) {
		return param.read({ element });
	}
	if ("params" in element) {
		return element.params[param.key] ?? param.default;
	}
	return null;
}

export function writeElementParamValue({
	element,
	param,
	value,
}: {
	element: TimelineElement;
	param: ElementParamDefinition;
	value: ParamValue;
}): TimelineElement {
	if (param.write) {
		return param.write({ element, value });
	}
	if ("params" in element) {
		return {
			...element,
			params: {
				...element.params,
				[param.key]: value,
			},
		};
	}
	return element;
}

export function buildElementParamValues({
	element,
}: {
	element: TimelineElement;
}): ParamValues {
	const values: ParamValues = {};
	for (const param of getElementParams({ element })) {
		const value = readElementParamValue({ element, param });
		if (value !== null) {
			values[param.key] = value;
		}
	}
	return values;
}

