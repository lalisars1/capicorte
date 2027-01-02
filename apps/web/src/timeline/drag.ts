import type { MaskableElement, VisualElement } from "./types";
import type { ParamValues } from "@/params";
import type { TransitionChoice, TransitionType } from "@/transitions";

interface BaseDragData {
	id: string;
	name: string;
}

export interface MediaDragData extends BaseDragData {
	type: "media";
	mediaType: "image" | "video" | "audio";
	targetElementTypes?: MaskableElement["type"][];
}

export interface TextDragData extends BaseDragData {
	type: "text";
	content: string;
	/** The look and the movement of a ready-made text. */
	params?: ParamValues;
}

export interface StickerDragData extends BaseDragData {
	type: "sticker";
	stickerId: string;
}

export interface GraphicDragData extends BaseDragData {
	type: "graphic";
	definitionId: string;
	params: Partial<ParamValues>;
}

export interface EffectDragData extends BaseDragData {
	type: "effect";
	effectType: string;
	targetElementTypes: VisualElement["type"][];
}

/** Unlike the others, it goes on a cut and does not become an element. */
export interface TransitionDragData extends BaseDragData {
	type: "transition";
	transitionType: TransitionType;
	recipe?: TransitionChoice["recipe"];
}

export type TimelineDragData =
	| MediaDragData
	| TextDragData
	| StickerDragData
	| GraphicDragData
	| EffectDragData
	| TransitionDragData;
