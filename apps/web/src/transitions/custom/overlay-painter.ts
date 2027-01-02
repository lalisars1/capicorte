import {
	getOverlayPose,
	type OverlayBackground,
	type RecipeOverlay,
} from "./overlay";
import type { RecipeDirection } from "./recipe";

const DIRECTIONS: Record<RecipeDirection, { x: number; y: number }> = {
	left: { x: -1, y: 0 },
	right: { x: 1, y: 0 },
	up: { x: 0, y: -1 },
	down: { x: 0, y: 1 },
};

const VERTEX_SOURCE = `
attribute vec2 position;
varying vec2 uv;
void main() {
	uv = vec2(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
	gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAGMENT_SOURCE = `
precision highp float;
varying vec2 uv;
uniform sampler2D picture;
uniform float isGreen;
void main() {
	vec4 color = texture2D(picture, uv);
	float others = max(color.r, color.b);
	if (isGreen == 1.0) {
		float shown = (1.0 - smoothstep(0.08, 0.32, color.g - others)) * color.a;
		// The edges keep some green light, which would show around them
		gl_FragColor = vec4(vec3(color.r, min(color.g, others), color.b) * shown, shown);
	} else {
		// What is half dark becomes half transparent, as smoke and fire need
		gl_FragColor = vec4(color.rgb * color.a, max(others, color.g) * color.a);
	}
}`;

interface Remover {
	gl: WebGLRenderingContext;
	canvas: OffscreenCanvas;
	isGreen: WebGLUniformLocation | null;
}

let remover: Remover | null = null;

function createRemover(): Remover | null {
	const canvas = new OffscreenCanvas(16, 16);
	const gl = canvas.getContext("webgl", { antialias: false, depth: false });
	if (!gl) return null;
	const program = gl.createProgram();
	const sources = [
		[gl.VERTEX_SHADER, VERTEX_SOURCE],
		[gl.FRAGMENT_SHADER, FRAGMENT_SOURCE],
	] as const;
	for (const [kind, source] of sources) {
		const shader = gl.createShader(kind);
		if (!shader) return null;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
	}
	gl.bindAttribLocation(program, 0, "position");
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
	gl.useProgram(program);

	// One triangle that covers the whole canvas
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(
		gl.ARRAY_BUFFER,
		new Float32Array([-1, -1, 3, -1, -1, 3]),
		gl.STATIC_DRAW,
	);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
	gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	return { gl, canvas, isGreen: gl.getUniformLocation(program, "isGreen") };
}

/** The canvas is reused, so it must be read before the next call. */
function removeBackground({
	source,
	width,
	height,
	background,
}: {
	source: TexImageSource;
	width: number;
	height: number;
	background: Exclude<OverlayBackground, "keep">;
}): CanvasImageSource | null {
	if (!remover || remover.gl.isContextLost()) remover = createRemover();
	if (!remover) return null;
	const { gl, canvas, isGreen } = remover;
	const limit = Math.min(1, 4096 / Math.max(width, height));
	canvas.width = Math.max(1, Math.round(width * limit));
	canvas.height = Math.max(1, Math.round(height * limit));
	gl.viewport(0, 0, canvas.width, canvas.height);
	gl.texImage2D(
		gl.TEXTURE_2D,
		0,
		gl.RGBA,
		gl.RGBA,
		gl.UNSIGNED_BYTE,
		source,
	);
	gl.uniform1f(isGreen, background === "green" ? 1 : 0);
	gl.drawArrays(gl.TRIANGLES, 0, 3);
	return canvas;
}

export type OverlaySource = HTMLImageElement | HTMLCanvasElement | OffscreenCanvas;

/** Draws it over what the canvas already has. */
export function drawOverlay({
	ctx,
	overlay,
	direction,
	source,
	progress,
	width,
	height,
}: {
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
	overlay: RecipeOverlay;
	direction: RecipeDirection;
	source: OverlaySource;
	progress: number;
	width: number;
	height: number;
}) {
	const pose = getOverlayPose({
		overlay,
		direction: DIRECTIONS[direction],
		progress,
		canvas: { width, height },
	});
	if (pose.opacity <= 0 || pose.width < 1 || pose.height < 1) return;
	const picture =
		overlay.background === "keep"
			? source
			: removeBackground({
					source,
					width: source.width,
					height: source.height,
					background: overlay.background,
				});
	if (!picture) return;
	ctx.save();
	ctx.imageSmoothingQuality = "high";
	ctx.globalAlpha = pose.opacity;
	ctx.translate(pose.centerX, pose.centerY);
	ctx.rotate(pose.angle);
	ctx.drawImage(
		picture,
		-pose.width / 2,
		-pose.height / 2,
		pose.width,
		pose.height,
	);
	ctx.restore();
}
