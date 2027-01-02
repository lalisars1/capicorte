import type { MixTransitionType } from "@/transitions";
import { getRecipePicture } from "@/transitions/custom/picture";
import type { TransitionRecipe } from "@/transitions/custom/recipe";
import {
	getRecipeUniforms,
	RECIPE_SHADER,
	RECIPE_UNIFORMS,
	type RecipeUniform,
} from "@/transitions/custom/shader";
import { GL_TRANSITIONS } from "@/transitions/gl-transitions/shaders";

/** A rectangle in whole pixels, measured from the top left corner. */
export interface MixArea {
	x: number;
	y: number;
	width: number;
	height: number;
}

export type MixSide = "from" | "to";

const SIDES: MixSide[] = ["from", "to"];
/** The texture that says where a transition of the user starts. */
const ORDER_UNIT = SIDES.length;

const VERTEX_SOURCE = `
attribute vec2 position;
varying vec2 areaPosition;
void main() {
	areaPosition = position * 0.5 + 0.5;
	gl_Position = vec4(position, 0.0, 1.0);
}`;

// The names that every transition of the collection expects to find
const HEADER = `
precision highp float;
varying vec2 areaPosition;
uniform sampler2D fromPicture;
uniform sampler2D toPicture;
uniform vec2 pictureSize;
uniform vec4 pictureArea;
uniform float progress;
uniform float ratio;
vec2 pictureCoordinates(vec2 uv) {
	vec2 pixel = pictureArea.xy + vec2(uv.x, 1.0 - uv.y) * pictureArea.zw;
	return clamp(pixel, pictureArea.xy + 0.5, pictureArea.xy + pictureArea.zw - 0.5) / pictureSize;
}
vec4 getFromColor(vec2 uv) { return texture2D(fromPicture, pictureCoordinates(uv)); }
vec4 getToColor(vec2 uv) { return texture2D(toPicture, pictureCoordinates(uv)); }
`;

const FOOTER = `
void main() { gl_FragColor = vec4(transition(areaPosition).rgb, 1.0); }`;

interface MixProgram {
	program: WebGLProgram;
	uniforms: Record<
		"fromPicture" | "toPicture" | "pictureSize" | "pictureArea" | "progress" | "ratio",
		WebGLUniformLocation | null
	>;
	/** Only in the program that draws the transitions of the user. */
	recipeUniforms: RecipeLocations | null;
}

type RecipeLocations = Record<
	RecipeUniform | "orderPicture",
	WebGLUniformLocation | null
>;

interface MixContext {
	gl: WebGL2RenderingContext;
	textures: Record<MixSide, WebGLTexture>;
	order: { texture: WebGLTexture; source: OffscreenCanvas | null };
	/** Handed to the graphics card, which may still be compiling them. */
	started: Map<MixTransitionType, WebGLProgram>;
	programs: Map<MixTransitionType, MixProgram>;
}

/** Mixes two pictures pixel by pixel, on the graphics card. */
class TransitionMixer {
	private context: MixContext | null = null;

	/** Copies one of the two pictures. Both must have the same size. */
	setPicture({
		side,
		source,
	}: {
		side: MixSide;
		source: OffscreenCanvas | HTMLCanvasElement;
	}) {
		const { gl, textures } = this.getContext();
		gl.activeTexture(gl.TEXTURE0 + SIDES.indexOf(side));
		gl.bindTexture(gl.TEXTURE_2D, textures[side]);
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.RGBA,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			source,
		);
	}

	/** The canvas is reused, so it must be read before the next call. */
	mix({
		type,
		recipe,
		progress,
		pictureWidth,
		pictureHeight,
		area,
	}: {
		type: MixTransitionType;
		/** Needed by "custom". Its picture must be loaded already. */
		recipe?: TransitionRecipe;
		progress: number;
		pictureWidth: number;
		pictureHeight: number;
		area: MixArea;
	}): OffscreenCanvas {
		const context = this.getContext();
		const { gl } = context;
		const { canvas } = gl;
		if (!(canvas instanceof OffscreenCanvas)) throw new Error(MIX_ERROR);
		if (canvas.width !== area.width) canvas.width = area.width;
		if (canvas.height !== area.height) canvas.height = area.height;

		const { program, uniforms, recipeUniforms } = getProgram({
			context,
			type,
		});
		gl.viewport(0, 0, area.width, area.height);
		gl.useProgram(program);
		gl.uniform1i(uniforms.fromPicture, SIDES.indexOf("from"));
		gl.uniform1i(uniforms.toPicture, SIDES.indexOf("to"));
		gl.uniform2f(uniforms.pictureSize, pictureWidth, pictureHeight);
		gl.uniform4f(
			uniforms.pictureArea,
			area.x,
			area.y,
			area.width,
			area.height,
		);
		gl.uniform1f(
			uniforms.progress,
			recipe && recipeUniforms
				? applyRecipe({ context, recipeUniforms, recipe, progress })
				: progress,
		);
		gl.uniform1f(uniforms.ratio, area.width / area.height);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		return canvas;
	}

	/**
	 * Compiling takes a moment. Done ahead, it neither blocks the window nor
	 * makes the first time a transition plays stutter.
	 */
	async prepare({ type }: { type: MixTransitionType }): Promise<void> {
		const context = this.getContext();
		const { gl } = context;
		const parallel = gl.getExtension("KHR_parallel_shader_compile");
		const program = startProgram({ context, type });
		while (
			parallel &&
			!context.programs.has(type) &&
			!gl.isContextLost() &&
			!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)
		) {
			await new Promise((resolve) => setTimeout(resolve, 30));
		}
	}

	private getContext(): MixContext {
		if (this.context && !this.context.gl.isContextLost()) return this.context;
		this.context = createContext({ canvas: new OffscreenCanvas(16, 16) });
		return this.context;
	}
}

/** Returns how much of the change is done at this moment. */
function applyRecipe({
	context: { gl, order },
	recipeUniforms,
	recipe,
	progress,
}: {
	context: MixContext;
	recipeUniforms: RecipeLocations;
	recipe: TransitionRecipe;
	progress: number;
}): number {
	const picture =
		recipe.swap === "picture"
			? getRecipePicture({ picture: recipe.picture })
			: null;
	gl.activeTexture(gl.TEXTURE0 + ORDER_UNIT);
	gl.bindTexture(gl.TEXTURE_2D, order.texture);
	if (picture && order.source !== picture) {
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.RGBA,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			picture,
		);
		order.source = picture;
	}
	gl.uniform1i(recipeUniforms.orderPicture, ORDER_UNIT);

	const { done, values } = getRecipeUniforms({
		recipe,
		progress,
		hasPicture: picture !== null,
	});
	for (const name of RECIPE_UNIFORMS) {
		const value = values[name];
		const location = recipeUniforms[name];
		if (value.length === 3) gl.uniform3fv(location, value);
		else if (value.length === 2) gl.uniform2fv(location, value);
		else gl.uniform1fv(location, value);
	}
	return done;
}

const MIX_ERROR = "Não foi possível desenhar a transição";

function createContext({ canvas }: { canvas: OffscreenCanvas }): MixContext {
	const gl = canvas.getContext("webgl2", {
		alpha: false,
		antialias: false,
		depth: false,
		powerPreference: "high-performance",
	});
	if (!gl) throw new Error(MIX_ERROR);

	// One triangle that covers the whole canvas
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(
		gl.ARRAY_BUFFER,
		new Float32Array([-1, -1, 3, -1, -1, 3]),
		gl.STATIC_DRAW,
	);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

	return {
		gl,
		textures: { from: createTexture({ gl }), to: createTexture({ gl }) },
		order: { texture: createTexture({ gl }), source: null },
		started: new Map(),
		programs: new Map(),
	};
}

function createTexture({ gl }: { gl: WebGL2RenderingContext }): WebGLTexture {
	const texture = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	return texture;
}

function getShader({ type }: { type: MixTransitionType }): string {
	return type === "custom" ? RECIPE_SHADER : GL_TRANSITIONS[type];
}

function startProgram({
	context: { gl, started },
	type,
}: {
	context: MixContext;
	type: MixTransitionType;
}): WebGLProgram {
	const existing = started.get(type);
	if (existing) return existing;

	const program = gl.createProgram();
	const sources = [
		[gl.VERTEX_SHADER, VERTEX_SOURCE],
		[gl.FRAGMENT_SHADER, HEADER + getShader({ type }) + FOOTER],
	] as const;
	for (const [kind, source] of sources) {
		const shader = gl.createShader(kind);
		if (!shader) throw new Error(MIX_ERROR);
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
		gl.deleteShader(shader);
	}
	gl.bindAttribLocation(program, 0, "position");
	gl.linkProgram(program);
	started.set(type, program);
	return program;
}

function getProgram({
	context,
	type,
}: {
	context: MixContext;
	type: MixTransitionType;
}): MixProgram {
	const { gl, programs } = context;
	const existing = programs.get(type);
	if (existing) return existing;

	const program = startProgram({ context, type });
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`${MIX_ERROR} (${type})`);
	}

	const locate = (name: string) => gl.getUniformLocation(program, name);
	const created: MixProgram = {
		program,
		uniforms: {
			fromPicture: locate("fromPicture"),
			toPicture: locate("toPicture"),
			pictureSize: locate("pictureSize"),
			pictureArea: locate("pictureArea"),
			progress: locate("progress"),
			ratio: locate("ratio"),
		},
		recipeUniforms: type === "custom" ? locateRecipe({ locate }) : null,
	};
	programs.set(type, created);
	return created;
}

function locateRecipe({
	locate,
}: {
	locate: (name: string) => WebGLUniformLocation | null;
}): RecipeLocations {
	return Object.fromEntries(
		["orderPicture", ...RECIPE_UNIFORMS].map((name) => [name, locate(name)]),
	) as RecipeLocations;
}

export const transitionMixer = new TransitionMixer();
