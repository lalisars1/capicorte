import { getPictureVersion } from "@/services/video-cache/picture-version";
import { effectsRegistry } from "@/effects";
import type { CanvasEffectInstance } from "@/effects/types";
import { removeColor } from "./chroma-keyer";
import type {
	TextureCanvasDrawFn,
	TextureUploadDescriptor,
} from "./compositor/types";

type AnyContext = Parameters<TextureCanvasDrawFn>[0];

// Reused between frames. A texture with effects can be the source of another
// one, so each nesting level has its own.
const scratch = new Map<string, OffscreenCanvasRenderingContext2D>();
let depth = 0;

function getScratch({
	slot,
	width,
	height,
}: {
	slot: string;
	width: number;
	height: number;
}): OffscreenCanvasRenderingContext2D {
	const key = `${depth}:${slot}`;
	let ctx = scratch.get(key);
	if (!ctx) {
		const created = new OffscreenCanvas(width, height).getContext("2d");
		if (!created) throw new Error("Não foi possível desenhar a imagem");
		ctx = created;
		scratch.set(key, ctx);
	}
	// Setting the size also clears the canvas and its settings
	ctx.canvas.width = width;
	ctx.canvas.height = height;
	return ctx;
}

/** Draws `drawSource` with the effects applied, in order. */
export function drawWithCanvasEffects({
	ctx,
	width,
	height,
	effects,
	hasOverlay = true,
	drawSource,
}: {
	ctx: AnyContext;
	width: number;
	height: number;
	effects: CanvasEffectInstance[];
	hasOverlay?: boolean;
	drawSource: TextureCanvasDrawFn;
}): void {
	depth += 1;
	try {
		let current = getScratch({ slot: "a", width, height });
		drawSource(current);

		effects.forEach(({ type, params: effectParams }, index) => {
			const effect = effectsRegistry.get(type).canvas;
			if (!effect) return;
			const next = getScratch({
				slot: index % 2 === 0 ? "b" : "a",
				width,
				height,
			});
			const key = effect.key?.({ effectParams });
			const source = key
				? removeColor({ source: current.canvas, key })
				: current.canvas;
			const block = effect.pixelSize?.({ effectParams, width, height }) ?? 1;
			next.filter = effect.filter?.({ effectParams }) ?? "none";
			if (block > 1) {
				const columns = Math.max(1, Math.round(width / block));
				const rows = Math.max(1, Math.round(height / block));
				const small = getScratch({
					slot: "small",
					width: columns,
					height: rows,
				});
				small.imageSmoothingQuality = "high";
				small.drawImage(source, 0, 0, columns, rows);
				next.imageSmoothingEnabled = false;
				next.drawImage(small.canvas, 0, 0, width, height);
			} else {
				next.drawImage(source, 0, 0);
			}
			next.filter = "none";
			if (hasOverlay && effect.overlay) {
				next.save();
				next.globalCompositeOperation = "source-atop";
				effect.overlay({ ctx: next, effectParams, width, height });
				next.restore();
			}
			current = next;
		});

		ctx.drawImage(current.canvas, 0, 0);
	} finally {
		depth -= 1;
	}
}

/** The same texture with the effects applied, redrawn only when needed. */
export function withCanvasEffects({
	texture,
	effects,
	hasOverlay = true,
}: {
	texture: TextureUploadDescriptor;
	effects: CanvasEffectInstance[];
	hasOverlay?: boolean;
}): TextureUploadDescriptor {
	if (effects.length === 0) return texture;
	const { id, width, height } = texture;
	const sourceHash =
		texture.kind === "external"
			? `external:${identityKey(texture.source)}`
			: texture.contentHash;
	return {
		kind: "rendered",
		id,
		contentHash: `${sourceHash}|effects:${hasOverlay}:${JSON.stringify(effects)}`,
		width,
		height,
		draw: (ctx) =>
			drawWithCanvasEffects({
				ctx,
				width,
				height,
				effects,
				hasOverlay,
				drawSource:
					texture.kind === "external"
						? (sourceCtx) =>
								sourceCtx.drawImage(texture.source, 0, 0, width, height)
						: texture.draw,
			}),
	};
}

// Stable identity key for CanvasImageSource. Using a WeakMap → counter keeps
// hash string length bounded and avoids holding sources alive. The version
// changes when a canvas of the video reader gets another picture.
const identityKeys = new WeakMap<object, number>();
let nextIdentity = 1;
export function identityKey(source: CanvasImageSource): string {
	let key = identityKeys.get(source);
	if (key === undefined) {
		key = nextIdentity++;
		identityKeys.set(source, key);
	}
	return `@${key}:${getPictureVersion({ canvas: source })}`;
}
