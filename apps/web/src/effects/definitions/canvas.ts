import type { CanvasEffect, EffectDefinition } from "@/effects/types";
import type { ParamDefinition, ParamValues } from "@/params";

const GRAIN_TILE_SIZE = 256;

function percent({
	key = "intensity",
	label = "Intensidade",
	value,
	min = 0,
	max = 100,
}: {
	key?: string;
	label?: string;
	value: number;
	min?: number;
	max?: number;
}): ParamDefinition {
	return { key, label, type: "number", default: value, min, max, step: 1 };
}

/** Value of a percent parameter as a fraction. */
function amount(params: ParamValues, key = "intensity"): number {
	const value = Number(params[key]);
	return Number.isFinite(value) ? value / 100 : 0;
}

function defineCanvasEffect({
	params = [percent({ value: 100 })],
	...definition
}: {
	type: string;
	name: string;
	keywords: string[];
	params?: ParamDefinition[];
	canvas: CanvasEffect;
}): EffectDefinition {
	return { ...definition, params, renderer: { passes: [] } };
}

function tint(color: string): NonNullable<CanvasEffect["overlay"]> {
	return ({ ctx, effectParams, width, height }) => {
		ctx.globalAlpha = amount(effectParams) * 0.25;
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, width, height);
	};
}

const vignette: NonNullable<CanvasEffect["overlay"]> = ({
	ctx,
	effectParams,
	width,
	height,
}) => {
	const radius = Math.hypot(width, height) / 2;
	const gradient = ctx.createRadialGradient(
		width / 2,
		height / 2,
		radius * 0.35,
		width / 2,
		height / 2,
		radius,
	);
	gradient.addColorStop(0, "rgba(0,0,0,0)");
	gradient.addColorStop(1, `rgba(0,0,0,${amount(effectParams)})`);
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, width, height);
};

let grainTile: OffscreenCanvas | null = null;

function getGrainTile(): OffscreenCanvas | null {
	if (grainTile) return grainTile;
	const canvas = new OffscreenCanvas(GRAIN_TILE_SIZE, GRAIN_TILE_SIZE);
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	const image = ctx.createImageData(GRAIN_TILE_SIZE, GRAIN_TILE_SIZE);
	for (let i = 0; i < image.data.length; i += 4) {
		const isLight = Math.random() > 0.5;
		image.data.fill(isLight ? 255 : 0, i, i + 3);
		image.data[i + 3] = Math.random() * 255;
	}
	ctx.putImageData(image, 0, 0);
	grainTile = canvas;
	return canvas;
}

const grain: NonNullable<CanvasEffect["overlay"]> = ({
	ctx,
	effectParams,
	width,
	height,
}) => {
	const tile = getGrainTile();
	const pattern = tile && ctx.createPattern(tile, "repeat");
	if (!pattern) return;
	// Same look at any resolution
	const scale = Math.max(1, Math.min(width, height) / 1080);
	ctx.globalAlpha = amount(effectParams) * 0.45;
	ctx.fillStyle = pattern;
	ctx.scale(scale, scale);
	ctx.fillRect(0, 0, width / scale, height / scale);
};

const scanLines: NonNullable<CanvasEffect["overlay"]> = ({
	ctx,
	effectParams,
	width,
	height,
}) => {
	const spacing = Math.max(2, height / 180);
	ctx.fillStyle = `rgba(0,0,0,${amount(effectParams) * 0.45})`;
	for (let y = 0; y < height; y += spacing) {
		ctx.fillRect(0, y, width, spacing / 2);
	}
};

export const canvasEffectDefinitions: EffectDefinition[] = [
	defineCanvasEffect({
		type: "color-adjust",
		name: "Ajuste de cor",
		keywords: ["brilho", "contraste", "saturação", "cor", "brightness"],
		params: [
			percent({ key: "brightness", label: "Brilho", value: 110, max: 200 }),
			percent({ key: "contrast", label: "Contraste", value: 110, max: 200 }),
			percent({ key: "saturation", label: "Saturação", value: 120, max: 300 }),
			percent({ key: "hue", label: "Matiz", value: 0, min: -180, max: 180 }),
		],
		canvas: {
			filter: ({ effectParams }) =>
				`brightness(${amount(effectParams, "brightness")}) contrast(${amount(effectParams, "contrast")}) saturate(${amount(effectParams, "saturation")}) hue-rotate(${amount(effectParams, "hue") * 100}deg)`,
		},
	}),
	defineCanvasEffect({
		type: "black-white",
		name: "Preto e branco",
		keywords: ["pb", "cinza", "grayscale"],
		canvas: {
			filter: ({ effectParams }) => `grayscale(${amount(effectParams)})`,
		},
	}),
	defineCanvasEffect({
		type: "sepia",
		name: "Sépia",
		keywords: ["antigo", "retrô", "marrom"],
		canvas: {
			filter: ({ effectParams }) => `sepia(${amount(effectParams)})`,
		},
	}),
	defineCanvasEffect({
		type: "vivid",
		name: "Cores vivas",
		keywords: ["vivo", "saturado", "vibrante"],
		params: [percent({ value: 60 })],
		canvas: {
			filter: ({ effectParams }) =>
				`saturate(${1 + amount(effectParams)}) contrast(${1 + amount(effectParams) * 0.25})`,
		},
	}),
	defineCanvasEffect({
		type: "warm",
		name: "Quente",
		keywords: ["sol", "laranja", "verão"],
		params: [percent({ value: 70 })],
		canvas: { overlay: tint("rgb(255,140,40)") },
	}),
	defineCanvasEffect({
		type: "cool",
		name: "Frio",
		keywords: ["azul", "gelo", "inverno"],
		params: [percent({ value: 70 })],
		canvas: { overlay: tint("rgb(40,110,255)") },
	}),
	defineCanvasEffect({
		type: "vintage",
		name: "Filme antigo",
		keywords: ["vintage", "retrô", "cinema"],
		params: [percent({ value: 70 })],
		canvas: {
			filter: ({ effectParams }) =>
				`sepia(${amount(effectParams) * 0.6}) contrast(${1 - amount(effectParams) * 0.1})`,
			overlay: (params) => {
				params.ctx.save();
				vignette(params);
				params.ctx.restore();
				grain(params);
			},
		},
	}),
	defineCanvasEffect({
		type: "vignette",
		name: "Vinheta",
		keywords: ["borda", "escuro", "vignette"],
		params: [percent({ value: 70 })],
		canvas: { overlay: vignette },
	}),
	defineCanvasEffect({
		type: "pixelate",
		name: "Pixelar",
		keywords: ["censura", "mosaico", "pixel"],
		params: [percent({ key: "size", label: "Tamanho", value: 25, min: 1 })],
		canvas: {
			pixelSize: ({ effectParams, width, height }) =>
				Math.max(1, amount(effectParams, "size") * Math.min(width, height) * 0.1),
		},
	}),
	defineCanvasEffect({
		type: "grain",
		name: "Granulado",
		keywords: ["ruído", "noise", "filme"],
		params: [percent({ value: 50 })],
		canvas: { overlay: grain },
	}),
	defineCanvasEffect({
		type: "old-tv",
		name: "TV antiga",
		keywords: ["vhs", "linhas", "crt"],
		params: [percent({ value: 70 })],
		canvas: {
			filter: ({ effectParams }) =>
				`contrast(${1 + amount(effectParams) * 0.2}) saturate(${1 + amount(effectParams) * 0.4})`,
			overlay: scanLines,
		},
	}),
	defineCanvasEffect({
		type: "negative",
		name: "Negativo",
		keywords: ["inverter", "invert"],
		canvas: {
			filter: ({ effectParams }) => `invert(${amount(effectParams)})`,
		},
	}),
];
