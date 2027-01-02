import { BaseNode } from "./base-node";
import type {
	CanvasEffectInstance,
	Effect,
	EffectPass,
} from "@/effects/types";
import type { Mask } from "@/masks/types";
import type { BlendMode, Transform } from "@/rendering";
import type { RetimeConfig, VisualElement } from "@/timeline";
import type { TransitionChoice } from "@/transitions";
import type { MediaAsset } from "@/media/types";
import type { TransitionRole } from "../transition-look";

export interface NodeTransition extends TransitionChoice {
	role: TransitionRole;
	startTime: number;
	duration: number;
	/** The clip on the other side of the cut. */
	partner: VisualNode | null;
	/** On the main track, darkening covers the whole canvas. */
	isMainTrack: boolean;
	/** The file that passes in front of the clips. */
	overlayAsset?: MediaAsset;
}

export interface ResolvedTransition {
	transition: NodeTransition;
	progress: number;
}

export interface VisualNodeParams {
	duration: number;
	timeOffset: number;
	trimStart: number;
	trimEnd: number;
	retime?: RetimeConfig;
	transform: Transform;
	animations?: VisualElement["animations"];
	opacity: number;
	blendMode?: BlendMode;
	effects?: Effect[];
	masks?: Mask[];
	transitions?: NodeTransition[];
	/** Whether the source surely has no transparent pixels. */
	isOpaque?: boolean;
}

export interface ResolvedVisualNodeState {
	localTime: number;
	transform: Transform;
	opacity: number;
	effectPasses: EffectPass[][];
	canvasEffects: CanvasEffectInstance[];
	transition: ResolvedTransition | null;
}

export interface ResolvedVisualSourceNodeState extends ResolvedVisualNodeState {
	source: CanvasImageSource;
	sourceWidth: number;
	sourceHeight: number;
}

export abstract class VisualNode<
	Params extends VisualNodeParams = VisualNodeParams,
	Resolved extends ResolvedVisualNodeState = ResolvedVisualNodeState,
> extends BaseNode<Params, Resolved> {}
