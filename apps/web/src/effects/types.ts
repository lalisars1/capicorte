import type { ParamDefinition, ParamValues } from "@/params";

export interface Effect {
	id: string;
	type: string;
	params: ParamValues;
	enabled: boolean;
}

export type EffectUniformValue = number | number[];

export interface EffectPass {
	shader: string;
	uniforms: Record<string, EffectUniformValue>;
}

export interface EffectPassTemplate {
	shader: string;
	uniforms(params: {
		effectParams: ParamValues;
		width: number;
		height: number;
	}): Record<string, EffectUniformValue>;
}

export interface EffectRendererConfig {
	passes: EffectPassTemplate[];
	buildPasses?: (params: {
		effectParams: ParamValues;
		width: number;
		height: number;
	}) => EffectPass[];
}

/** All but the color go from 0 to 1. */
export interface ChromaKey {
	color: string;
	/** How much of the color is removed. */
	strength: number;
	softness: number;
	/** How much of the color is taken out of what stays. */
	spill: number;
}

/**
 * An effect painted on the pixels of a layer before it reaches the GPU, whose
 * compiled shaders only know how to blur. The steps run in this order.
 */
export interface CanvasEffect {
	/** Color that becomes transparent, before everything else. */
	key?: (params: { effectParams: ParamValues }) => ChromaKey;
	/** CSS filter for the whole layer. */
	filter?: (params: { effectParams: ParamValues }) => string;
	/** Size of the blocks, in pixels. */
	pixelSize?: (params: {
		effectParams: ParamValues;
		width: number;
		height: number;
	}) => number;
	/** Drawn on top, without covering what is transparent. */
	overlay?: (params: {
		ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
		effectParams: ParamValues;
		width: number;
		height: number;
	}) => void;
}

/** Plain data, so it can be part of a texture's content hash. */
export interface CanvasEffectInstance {
	type: string;
	params: ParamValues;
}

export interface EffectDefinition {
	type: string;
	name: string;
	keywords: string[];
	params: ParamDefinition[];
	renderer: EffectRendererConfig;
	canvas?: CanvasEffect;
	/** Shown when the effect is added with no clip selected, instead of adding it. */
	clipHint?: string;
	/** Finished picture for the card, where the usual one would not show the effect. */
	drawSample?: (params: {
		ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
		picture: CanvasImageSource;
		size: number;
	}) => void;
}
