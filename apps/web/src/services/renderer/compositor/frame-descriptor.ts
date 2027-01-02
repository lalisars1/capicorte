import { drawCssBackground } from "@/gradients";
import { getMaskDefinition } from "@/masks";
import { incrementCounter } from "@/diagnostics/render-perf";
import type { AnyBaseNode } from "../nodes/base-node";
import type { CanvasRenderer } from "../canvas-renderer";
import { createCanvasSurface } from "../canvas-utils";
import { identityKey, withCanvasEffects } from "../canvas-effects";
import {
	coversOnCanvas,
	getMixArea,
	getTransitionLook,
	type TransitionLook,
} from "../transition-look";
import { effectsRegistry } from "@/effects";
import { isMixTransition, type MixTransitionType } from "@/transitions";
import type { MediaAsset } from "@/media/types";
import { drawOverlay } from "@/transitions/custom/overlay-painter";
import { loadOverlaySource } from "@/transitions/custom/overlay-source";
import { loadRecipePicture } from "@/transitions/custom/picture";
import type { TransitionRecipe } from "@/transitions/custom/recipe";
import type { CanvasEffectInstance } from "@/effects/types";
import { BlurBackgroundNode } from "../nodes/blur-background-node";
import { ColorNode } from "../nodes/color-node";
import { EffectLayerNode } from "../nodes/effect-layer-node";
import {
	GraphicNode,
	type ResolvedGraphicNodeState,
} from "../nodes/graphic-node";
import { ImageNode } from "../nodes/image-node";
import { RootNode } from "../nodes/root-node";
import { StickerNode } from "../nodes/sticker-node";
import { renderTextToContext, TextNode } from "../nodes/text-node";
import { VideoNode } from "../nodes/video-node";
import type {
	ResolvedVisualSourceNodeState,
	VisualNode,
} from "../nodes/visual-node";
import type {
	FrameDescriptor,
	FrameItemDescriptor,
	LayerMaskDescriptor,
	QuadTransformDescriptor,
	TextureCanvasDrawFn,
	TextureUploadDescriptor,
	TransitionMixDescriptor,
} from "./types";
import { DEFAULT_GRAPHIC_SOURCE_SIZE } from "@/graphics";

export async function buildFrameDescriptor({
	node,
	renderer,
}: {
	node: AnyBaseNode;
	renderer: CanvasRenderer;
}): Promise<{
	frame: FrameDescriptor;
	textures: TextureUploadDescriptor[];
	/** In the order they must be drawn, before the frame. */
	mixes: TransitionMixDescriptor[];
}> {
	const items: FrameItemDescriptor[] = [];
	const mixes: TransitionMixDescriptor[] = [];
	const textures = new Map<string, TextureUploadDescriptor>();

	await collectNode({
		node,
		renderer,
		path: "root",
		items,
		textures,
		mixes,
	});

	incrementCounter({ name: "frameItems", by: items.length });
	incrementCounter({ name: "frameTextures", by: textures.size });

	return {
		frame: {
			width: renderer.width,
			height: renderer.height,
			clear: {
				color: [0, 0, 0, 1],
			},
			items,
		},
		textures: [...textures.values()],
		mixes,
	};
}

async function collectNode({
	node,
	renderer,
	path,
	items,
	textures,
	mixes,
}: {
	node: AnyBaseNode;
	renderer: CanvasRenderer;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	mixes: TransitionMixDescriptor[];
}): Promise<void> {
	if (node instanceof RootNode) {
		const mixed = new Set<AnyBaseNode>();
		for (let index = 0; index < node.children.length; index++) {
			const child = node.children[index];
			if (mixed.has(child)) continue;
			const childPath = `${path}:${index}`;
			const active = getActiveMix(child);
			if (active) {
				for (const clip of active.clips) mixed.add(clip.node);
				await collectMix({
					active,
					renderer,
					path: childPath,
					items,
					textures,
					mixes,
				});
				continue;
			}
			await collectNode({
				node: child,
				renderer,
				path: childPath,
				items,
				textures,
				mixes,
			});
		}
		return;
	}

	if (node instanceof ColorNode) {
		const textureId = `${path}:color`;
		const { width, height } = renderer;
		textures.set(textureId, {
			kind: "rendered",
			id: textureId,
			contentHash: `color:${node.params.color}:${width}x${height}`,
			width,
			height,
			draw: (ctx) => {
				if (/gradient\(/i.test(node.params.color)) {
					drawCssBackground({ ctx, width, height, css: node.params.color });
				} else {
					ctx.fillStyle = node.params.color;
					ctx.fillRect(0, 0, width, height);
				}
			},
		});
		items.push({
			type: "layer",
			textureId,
			transform: fullCanvasTransform(renderer),
			opacity: 1,
			blendMode: "normal",
			effectPassGroups: [],
			mask: null,
		});
		return;
	}

	if (node instanceof EffectLayerNode) {
		if (!node.resolved) {
			return;
		}
		const { passes, canvasEffect } = node.resolved;
		if (canvasEffect) {
			applySceneCanvasEffect({
				effect: canvasEffect,
				renderer,
				path,
				items,
				textures,
				mixes,
			});
		}
		if (passes.length > 0) {
			items.push({ type: "sceneEffect", effectPassGroups: [passes] });
		}
		return;
	}

	if (node instanceof BlurBackgroundNode) {
		if (!node.resolved) {
			return;
		}
		const textureId = `${path}:blur-background`;
		const { width, height } = renderer;
		const { backdropSource, passes } = node.resolved;
		// Backdrop pixels come from a decoded video/image frame whose identity
		// already changes when it changes. Hashing the source reference is
		// enough to let us skip redraws on frozen frames.
		const contentHash = `blur:${identityKey(backdropSource.source)}:${backdropSource.width}x${backdropSource.height}:${width}x${height}`;
		textures.set(textureId, {
			kind: "rendered",
			id: textureId,
			contentHash,
			width,
			height,
			draw: (ctx) => {
				const coverScale = Math.max(
					width / backdropSource.width,
					height / backdropSource.height,
				);
				const scaledWidth = backdropSource.width * coverScale;
				const scaledHeight = backdropSource.height * coverScale;
				const offsetX = (width - scaledWidth) / 2;
				const offsetY = (height - scaledHeight) / 2;
				ctx.drawImage(
					backdropSource.source,
					offsetX,
					offsetY,
					scaledWidth,
					scaledHeight,
				);
			},
		});
		items.push({
			type: "layer",
			textureId,
			transform: fullCanvasTransform(renderer),
			opacity: node.resolved.opacity,
			blendMode: "normal",
			effectPassGroups: passes.length > 0 ? [passes] : [],
			mask: null,
		});
		return;
	}

	if (
		node instanceof VideoNode ||
		node instanceof ImageNode ||
		node instanceof StickerNode ||
		node instanceof GraphicNode
	) {
		await collectVisualSourceNode({
			node,
			renderer,
			path,
			items,
			textures,
		});
		return;
	}

	if (node instanceof TextNode) {
		collectTextNode({
			node,
			renderer,
			path,
			items,
			textures,
		});
	}
}

type ClipNode = VideoNode | ImageNode;

interface ActiveMix {
	type: MixTransitionType;
	recipe?: TransitionRecipe;
	overlayAsset?: MediaAsset;
	progress: number;
	clips: Array<{ node: ClipNode; role: "in" | "out" }>;
}

function getActiveMix(node: AnyBaseNode): ActiveMix | null {
	if (!(node instanceof VideoNode || node instanceof ImageNode)) return null;
	const active = node.resolved?.transition;
	if (!active) return null;
	const { type, recipe, overlayAsset, role, partner } = active.transition;
	if (!isMixTransition(type)) return null;
	const clips: ActiveMix["clips"] = [{ node, role }];
	if (partner instanceof VideoNode || partner instanceof ImageNode) {
		clips.push({ node: partner, role: role === "in" ? "out" : "in" });
	}
	return { type, recipe, overlayAsset, progress: active.progress, clips };
}

async function collectMix({
	active: { type, recipe, overlayAsset, progress, clips },
	renderer,
	path,
	items,
	textures,
	mixes,
}: {
	active: ActiveMix;
	renderer: CanvasRenderer;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	mixes: TransitionMixDescriptor[];
}): Promise<void> {
	const sides: Record<"in" | "out", FrameItemDescriptor[]> = {
		in: [],
		out: [],
	};
	const transforms: QuadTransformDescriptor[] = [];
	for (const { node, role } of clips) {
		if (!node.resolved) continue;
		const { sourceWidth, sourceHeight } = node.resolved;
		transforms.push(
			computeVisualTransform({
				renderer,
				resolved: node.resolved,
				sourceWidth,
				sourceHeight,
			}),
		);
		await collectVisualSourceNode({
			node,
			renderer,
			path: `${path}:${role}`,
			items: sides[role],
			textures,
		});
	}
	const area = getMixArea({ transforms, canvas: renderer });
	if (!area) return;

	if (recipe?.swap === "picture" && recipe.picture) {
		await loadRecipePicture({ picture: recipe.picture });
	}

	const textureId = `${path}:transition`;
	mixes.push({
		textureId,
		type,
		recipe,
		progress,
		area,
		below: [...items],
		from: sides.out,
		to: sides.in,
	});
	items.push({
		type: "layer",
		textureId,
		transform: {
			centerX: area.x + area.width / 2,
			centerY: area.y + area.height / 2,
			width: area.width,
			height: area.height,
			rotationDegrees: 0,
			flipX: false,
			flipY: false,
		},
		opacity: 1,
		blendMode: "normal",
		effectPassGroups: [],
		mask: null,
	});

	if (recipe && overlayAsset) {
		await collectOverlay({
			recipe,
			asset: overlayAsset,
			progress,
			renderer,
			path,
			items,
			textures,
		});
	}
}

/** What passes in front of the two clips, over the whole canvas. */
async function collectOverlay({
	recipe: { overlay, direction },
	asset,
	progress,
	renderer: { width, height },
	path,
	items,
	textures,
}: {
	recipe: TransitionRecipe;
	asset: MediaAsset;
	progress: number;
	renderer: CanvasRenderer;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
}): Promise<void> {
	if (!overlay) return;
	const source = await loadOverlaySource({
		key: asset.id,
		file: asset.file,
		overlay,
		progress,
	});
	if (!source) return;

	const textureId = `${path}:transition-overlay`;
	textures.set(textureId, {
		kind: "rendered",
		id: textureId,
		// The same picture at the same place needs no new drawing
		contentHash: JSON.stringify([
			overlay,
			direction,
			source.version,
			overlay.entrance === "none" ? 0 : progress,
		]),
		width,
		height,
		draw: (ctx) =>
			drawOverlay({
				ctx,
				overlay,
				direction,
				source: source.picture,
				progress,
				width,
				height,
			}),
	});
	items.push({
		type: "layer",
		textureId,
		transform: {
			centerX: width / 2,
			centerY: height / 2,
			width,
			height,
			rotationDegrees: 0,
			flipX: false,
			flipY: false,
		},
		opacity: 1,
		blendMode: "normal",
		effectPassGroups: [],
		mask: null,
	});
}

async function collectVisualSourceNode({
	node,
	renderer,
	path,
	items,
	textures,
}: {
	node: VideoNode | ImageNode | StickerNode | GraphicNode;
	renderer: CanvasRenderer;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
}) {
	if (!node.resolved) {
		return;
	}

	const source =
		node instanceof GraphicNode
			? node.getSource({ resolvedParams: node.resolved.resolvedParams })
			: node.resolved.source;
	if (!source) {
		return;
	}

	const sourceWidth =
		node instanceof GraphicNode
			? DEFAULT_GRAPHIC_SOURCE_SIZE
			: (node.resolved as ResolvedVisualSourceNodeState).sourceWidth;
	const sourceHeight =
		node instanceof GraphicNode
			? DEFAULT_GRAPHIC_SOURCE_SIZE
			: (node.resolved as ResolvedVisualSourceNodeState).sourceHeight;

	const look = resolveTransitionLook({
		node,
		renderer,
		transform: computeVisualTransform({
			renderer,
			resolved: node.resolved,
			sourceWidth,
			sourceHeight,
		}),
	});
	const { transform } = look;
	if (look.opacity <= 0 || (look.clip && look.clip.left >= look.clip.right)) {
		return;
	}

	const textureId = `${path}:source`;
	textures.set(
		textureId,
		withCanvasEffects({
			texture: {
				kind: "external",
				id: textureId,
				source,
				width: sourceWidth,
				height: sourceHeight,
			},
			effects: node.resolved.canvasEffects,
		}),
	);

	const artifacts = buildMaskArtifacts({
		node,
		renderer,
		path,
		transform,
		textures,
	});
	const { strokeLayer } = artifacts;
	const mask = clipMask({
		clip: look.clip,
		mask: artifacts.mask,
		renderer,
		path,
		textures,
	});

	items.push({
		type: "layer",
		textureId,
		transform,
		opacity: node.resolved.opacity * look.opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: node.resolved.effectPasses,
		mask,
	});
	if (strokeLayer?.type === "layer") {
		items.push({
			...strokeLayer,
			opacity: strokeLayer.opacity * look.opacity,
			mask: clipMask({
				clip: look.clip,
				mask: null,
				renderer,
				path: `${path}:stroke`,
				textures,
			}),
		});
	}
	if (look.black > 0) {
		const isFullCanvas =
			node.resolved.transition?.transition.isMainTrack ?? false;
		const blackId = `${path}:transition-black`;
		textures.set(blackId, {
			kind: "rendered",
			id: blackId,
			contentHash: "black",
			width: 16,
			height: 16,
			draw: (ctx) => {
				ctx.fillStyle = "black";
				ctx.fillRect(0, 0, 16, 16);
			},
		});
		items.push({
			type: "layer",
			textureId: blackId,
			transform: isFullCanvas ? fullCanvasTransform(renderer) : transform,
			opacity: isFullCanvas
				? look.black
				: look.black * node.resolved.opacity,
			blendMode: "normal",
			effectPassGroups: [],
			mask: isFullCanvas ? null : mask,
		});
	}
}

function resolveTransitionLook({
	node,
	renderer,
	transform,
}: {
	node: VideoNode | ImageNode | StickerNode | GraphicNode;
	renderer: CanvasRenderer;
	transform: QuadTransformDescriptor;
}): TransitionLook {
	const active = node.resolved?.transition;
	const plain = { transform, opacity: 1, black: 0, clip: null };
	if (!active) return plain;

	const { type, role, partner, isMainTrack } = active.transition;
	if (isMixTransition(type)) return plain;
	const partnerState = partner?.resolved as
		| ResolvedVisualSourceNodeState
		| null
		| undefined;
	const otherTransform = partnerState
		? computeVisualTransform({
				renderer,
				resolved: partnerState,
				sourceWidth: partnerState.sourceWidth,
				sourceHeight: partnerState.sourceHeight,
			})
		: null;

	const look = getTransitionLook({
		type,
		role,
		progress: active.progress,
		transform,
		otherTransform,
		isCovered:
			role === "out" &&
			partner !== null &&
			otherTransform !== null &&
			isSolid(partner) &&
			coversOnCanvas({ top: otherTransform, bottom: transform, canvas: renderer }),
		canvas: renderer,
	});
	// A black box would show around a sticker-like picture over other tracks
	if (look.black > 0 && !isMainTrack && !isSolid(node)) {
		return { ...look, opacity: look.opacity * (1 - look.black), black: 0 };
	}
	return look;
}

function isSolid(node: Pick<VisualNode, "params" | "resolved">): boolean {
	const { isOpaque, blendMode, masks } = node.params;
	return (
		isOpaque === true &&
		(blendMode ?? "normal") === "normal" &&
		!masks?.length &&
		(node.resolved?.opacity ?? 0) >= 1
	);
}

/** Hides what is outside the columns of `clip`, on top of the clip's own mask. */
function clipMask({
	clip,
	mask,
	renderer,
	path,
	textures,
}: {
	clip: TransitionLook["clip"];
	mask: LayerMaskDescriptor | null;
	renderer: CanvasRenderer;
	path: string;
	textures: Map<string, TextureUploadDescriptor>;
}): LayerMaskDescriptor | null {
	if (!clip) return mask;
	const { width, height } = renderer;
	const own = mask ? textures.get(mask.textureId) : undefined;
	const ownMask = own?.kind === "rendered" ? own : null;
	const isInverted = mask !== null && ownMask !== null && mask.inverted;
	const textureId = `${path}:transition-mask`;
	textures.set(textureId, {
		kind: "rendered",
		id: textureId,
		contentHash: `clip:${clip.left}:${clip.right}:${width}x${height}:${isInverted}:${ownMask?.contentHash ?? ""}`,
		width,
		height,
		draw: (ctx) => {
			ctx.save();
			ctx.fillStyle = "white";
			if (!ownMask) {
				ctx.fillRect(clip.left, 0, clip.right - clip.left, height);
				ctx.restore();
				return;
			}
			ownMask.draw(ctx);
			for (const [left, right] of [
				[0, clip.left],
				[clip.right, width],
			]) {
				// An inverted mask hides what is painted
				if (isInverted) ctx.fillRect(left, 0, right - left, height);
				else ctx.clearRect(left, 0, right - left, height);
			}
			ctx.restore();
		},
	});
	return {
		textureId,
		feather: mask?.feather ?? 0,
		inverted: isInverted,
	};
}

function collectTextNode({
	node,
	renderer,
	path,
	items,
	textures,
}: {
	node: TextNode;
	renderer: CanvasRenderer;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
}) {
	if (!node.resolved) {
		return;
	}

	const textureId = `${path}:text`;
	const { width, height } = renderer;
	// Text output is fully determined by node.params + node.resolved. Both are
	// plain data we can stringify cheaply; the resolved measured layout is the
	// expensive part of text setup, so stringifying it here is orders of
	// magnitude cheaper than re-rasterizing when nothing changed.
	const contentHash = `text:${width}x${height}:${JSON.stringify({
		params: node.params,
		resolved: node.resolved,
	})}`;
	textures.set(
		textureId,
		withCanvasEffects({
			texture: {
				kind: "rendered",
				id: textureId,
				contentHash,
				width,
				height,
				draw: (ctx) => {
					renderTextToContext({ node, ctx });
				},
			},
			effects: node.resolved.canvasEffects,
		}),
	);
	items.push({
		type: "layer",
		textureId,
		transform: fullCanvasTransform(renderer),
		opacity: node.resolved.opacity,
		blendMode: node.params.blendMode ?? "normal",
		effectPassGroups: node.resolved.effectPasses,
		mask: null,
	});
}

function computeVisualTransform({
	renderer,
	resolved,
	sourceWidth,
	sourceHeight,
}: {
	renderer: CanvasRenderer;
	resolved: ResolvedVisualSourceNodeState | ResolvedGraphicNodeState;
	sourceWidth: number;
	sourceHeight: number;
}): QuadTransformDescriptor {
	const containScale = Math.min(
		renderer.width / sourceWidth,
		renderer.height / sourceHeight,
	);
	const scaledWidth = sourceWidth * containScale * resolved.transform.scaleX;
	const scaledHeight = sourceHeight * containScale * resolved.transform.scaleY;
	const absWidth = Math.abs(scaledWidth);
	const absHeight = Math.abs(scaledHeight);

	return {
		centerX: renderer.width / 2 + resolved.transform.position.x,
		centerY: renderer.height / 2 + resolved.transform.position.y,
		width: absWidth,
		height: absHeight,
		rotationDegrees: resolved.transform.rotate,
		flipX: scaledWidth < 0,
		flipY: scaledHeight < 0,
	};
}

function fullCanvasTransform(
	renderer: CanvasRenderer,
): QuadTransformDescriptor {
	return {
		centerX: renderer.width / 2,
		centerY: renderer.height / 2,
		width: renderer.width,
		height: renderer.height,
		rotationDegrees: 0,
		flipX: false,
		flipY: false,
	};
}

function buildMaskArtifacts({
	node,
	renderer,
	path,
	transform,
	textures,
}: {
	node: VideoNode | ImageNode | StickerNode | GraphicNode;
	renderer: CanvasRenderer;
	path: string;
	transform: QuadTransformDescriptor;
	textures: Map<string, TextureUploadDescriptor>;
}): {
	mask: LayerMaskDescriptor | null;
	strokeLayer: FrameItemDescriptor | null;
} {
	const mask = node.params.masks?.[0];
	if (!mask) {
		return { mask: null, strokeLayer: null };
	}

	const definition = getMaskDefinition(mask.type);

	if (definition.isActive?.(mask.params) === false) {
		return { mask: null, strokeLayer: null };
	}

	const { body } = definition.renderer;
	const usesOpaqueFastPath =
		body.kind === "drawWithFeather" &&
		mask.params.feather === 0 &&
		Boolean(body.opaqueFastPath);
	// drawWithFeather renderers encode feathering analytically in their canvas output
	// (e.g. split mask uses a linear gradient instead of JFA). The descriptor feather is
	// zeroed so the GPU compositor copies the mask texture as-is and does not run a second
	// JFA feather pass on top of an already-soft texture.
	const feather = body.kind === "drawWithFeather" ? 0 : mask.params.feather;

	const maskTextureId = `${path}:mask`;
	const { width: canvasWidth, height: canvasHeight } = renderer;
	const maskContentHash = `mask:${mask.type}:${JSON.stringify(mask.params)}:${transformHash(transform)}:${canvasWidth}x${canvasHeight}:body=${body.kind}:fastPath=${usesOpaqueFastPath}`;
	const drawMask: TextureCanvasDrawFn = (ctx) => {
		const { canvas: elementMaskCanvas, context: elementMaskCtx } =
			createCanvasSurface({
				width: Math.round(transform.width),
				height: Math.round(transform.height),
			});

		switch (body.kind) {
			case "fillPath": {
				const path2d = body.buildPath({
					resolvedParams: mask.params,
					width: transform.width,
					height: transform.height,
				});
				elementMaskCtx.fillStyle = "white";
				elementMaskCtx.fill(path2d);
				break;
			}
			case "drawOpaque":
				body.drawOpaque({
					resolvedParams: mask.params,
					ctx: elementMaskCtx,
					width: Math.round(transform.width),
					height: Math.round(transform.height),
				});
				break;
			case "drawWithFeather":
				if (usesOpaqueFastPath && body.opaqueFastPath) {
					const path2d = body.opaqueFastPath.buildPath({
						resolvedParams: mask.params,
						width: transform.width,
						height: transform.height,
					});
					elementMaskCtx.fillStyle = "white";
					elementMaskCtx.fill(path2d);
				} else {
					body.drawWithFeather({
						resolvedParams: mask.params,
						ctx: elementMaskCtx,
						width: Math.round(transform.width),
						height: Math.round(transform.height),
						feather: mask.params.feather,
					});
				}
				break;
		}

		drawTransformedCanvas({ ctx, source: elementMaskCanvas, transform });
	};
	textures.set(maskTextureId, {
		kind: "rendered",
		id: maskTextureId,
		contentHash: maskContentHash,
		width: canvasWidth,
		height: canvasHeight,
		draw: drawMask,
	});

	const stroke = definition.renderer.stroke;
	const hasStroke = mask.params.strokeWidth > 0 && Boolean(stroke);
	let strokeLayer: FrameItemDescriptor | null = null;
	if (hasStroke && stroke) {
		const strokeTextureId = `${path}:mask-stroke`;
		const strokeContentHash = `stroke:${mask.type}:${JSON.stringify(mask.params)}:${transformHash(transform)}:${canvasWidth}x${canvasHeight}:stroke=${stroke.kind}`;
		const drawStroke: TextureCanvasDrawFn = (ctx) => {
			const { canvas: strokeCanvas, context: strokeCtx } = createCanvasSurface({
				width: Math.round(transform.width),
				height: Math.round(transform.height),
			});

			switch (stroke.kind) {
				case "renderStroke":
					stroke.renderStroke({
						resolvedParams: mask.params,
						ctx: strokeCtx,
						width: transform.width,
						height: transform.height,
					});
					break;
				case "strokeFromPath": {
					const strokePath = stroke.buildStrokePath({
						resolvedParams: mask.params,
						width: transform.width,
						height: transform.height,
					});
					strokeCtx.strokeStyle = mask.params.strokeColor;
					strokeCtx.lineWidth = mask.params.strokeWidth;
					strokeCtx.stroke(strokePath);
					break;
				}
			}

			drawTransformedCanvas({ ctx, source: strokeCanvas, transform });
		};
		textures.set(strokeTextureId, {
			kind: "rendered",
			id: strokeTextureId,
			contentHash: strokeContentHash,
			width: canvasWidth,
			height: canvasHeight,
			draw: drawStroke,
		});
		strokeLayer = {
			type: "layer",
			textureId: strokeTextureId,
			transform: fullCanvasTransform(renderer),
			opacity: 1,
			blendMode: "normal",
			effectPassGroups: [],
			mask: null,
		};
	}

	return {
		mask: {
			textureId: maskTextureId,
			feather,
			inverted: mask.params.inverted,
		},
		strokeLayer,
	};
}

function drawTransformedCanvas({
	ctx,
	source,
	transform,
}: {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	source: CanvasImageSource;
	transform: QuadTransformDescriptor;
}) {
	const x = transform.centerX - transform.width / 2;
	const y = transform.centerY - transform.height / 2;
	const flipX = transform.flipX ? -1 : 1;
	const flipY = transform.flipY ? -1 : 1;
	const requiresTransform =
		transform.rotationDegrees !== 0 || flipX !== 1 || flipY !== 1;

	ctx.save();
	if (requiresTransform) {
		ctx.translate(transform.centerX, transform.centerY);
		ctx.rotate((transform.rotationDegrees * Math.PI) / 180);
		ctx.scale(flipX, flipY);
		ctx.translate(-transform.centerX, -transform.centerY);
	}
	ctx.drawImage(source, x, y, transform.width, transform.height);
	ctx.restore();
}

function transformHash(transform: QuadTransformDescriptor): string {
	return `${transform.centerX}:${transform.centerY}:${transform.width}:${transform.height}:${transform.rotationDegrees}:${transform.flipX ? 1 : 0}:${transform.flipY ? 1 : 0}`;
}

/**
 * The GPU only blurs whole scenes. Other scene effects change every layer
 * below them, and what they draw on top becomes a layer of its own.
 */
function applySceneCanvasEffect({
	effect,
	renderer,
	path,
	items,
	textures,
	mixes,
}: {
	effect: CanvasEffectInstance;
	renderer: CanvasRenderer;
	path: string;
	items: FrameItemDescriptor[];
	textures: Map<string, TextureUploadDescriptor>;
	mixes: TransitionMixDescriptor[];
}) {
	const definition = effectsRegistry.get(effect.type).canvas;
	if (!definition) return;

	if (definition.key || definition.filter || definition.pixelSize) {
		const mixedItems = mixes.flatMap(({ from, to }) => [...from, ...to]);
		for (const item of [...items, ...mixedItems]) {
			if (item.type !== "layer") continue;
			const texture = textures.get(item.textureId);
			if (!texture) continue;
			textures.set(
				item.textureId,
				withCanvasEffects({ texture, effects: [effect], hasOverlay: false }),
			);
		}
	}

	const { overlay } = definition;
	if (!overlay) return;
	const textureId = `${path}:effect-overlay`;
	const { width, height } = renderer;
	textures.set(textureId, {
		kind: "rendered",
		id: textureId,
		contentHash: `overlay:${width}x${height}:${JSON.stringify(effect)}`,
		width,
		height,
		draw: (ctx) => {
			ctx.save();
			overlay({ ctx, effectParams: effect.params, width, height });
			ctx.restore();
		},
	});
	items.push({
		type: "layer",
		textureId,
		transform: fullCanvasTransform(renderer),
		opacity: 1,
		blendMode: "normal",
		effectPassGroups: [],
		mask: null,
	});
}
