import { converter, parse } from "culori";
import type { ChromaKey } from "@/effects/types";

const KEY_ERROR = "Não foi possível remover o fundo";

const toRgb = converter("rgb");

/** Green when the text is not a color. */
function parseColor({ color }: { color: string }): [number, number, number] {
	const parsed = parse(color);
	if (!parsed) return [0, 1, 0];
	const { r, g, b } = toRgb(parsed);
	return [r, g, b];
}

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
uniform vec2 pixel;
uniform vec3 keyColor;
uniform float strength;
uniform float softness;
uniform float spill;

// Hue and saturation, without the brightness
vec2 tintOf(vec3 c) {
	return vec2(
		dot(c, vec3(-0.1687, -0.3313, 0.5)),
		dot(c, vec3(0.5, -0.4187, -0.0813)));
}

// Folds in a shaded screen are darker, not less green
float exposure(vec3 c) { return max(c.r, max(c.g, c.b)) + 0.15; }

// How much a tint leans to the key. Negative for every other hue
float lean(vec2 tint, vec2 direction) {
	return dot(tint, direction) - abs(tint.x * direction.y - tint.y * direction.x);
}

void main() {
	vec4 color = texture2D(picture, uv);
	// Videos keep one tint for every four pixels, so edges need their neighbors
	vec3 around = color.rgb * 0.4
		+ texture2D(picture, uv + vec2(pixel.x, 0.0)).rgb * 0.15
		+ texture2D(picture, uv - vec2(pixel.x, 0.0)).rgb * 0.15
		+ texture2D(picture, uv + vec2(0.0, pixel.y)).rgb * 0.15
		+ texture2D(picture, uv - vec2(0.0, pixel.y)).rgb * 0.15;

	vec2 keyTint = tintOf(keyColor);
	float keyAmount = length(keyTint);
	bool hasHue = keyAmount > 0.04;
	vec2 direction = hasHue ? keyTint / keyAmount : vec2(0.0);

	float match = hasHue
		? lean(tintOf(around), direction) / exposure(around)
		// Black, white and gray have no hue to look for
		: 0.3 - distance(around, keyColor) * 0.5;
	float start = mix(0.3, 0.01, strength);
	float end = start + mix(0.01, 0.25, softness);
	float alpha = strength > 0.0 ? 1.0 - smoothstep(start, end, match) : 1.0;

	vec3 result = color.rgb;
	if (hasHue) {
		// Taken from the tint alone, so that the brightness stays
		vec2 tint = tintOf(result);
		tint -= direction * max(0.0, lean(tint, direction)) * spill;
		float light = dot(result, vec3(0.299, 0.587, 0.114));
		result = clamp(vec3(
			light + 1.402 * tint.y,
			light - 0.344136 * tint.x - 0.714136 * tint.y,
			light + 1.772 * tint.x), 0.0, 1.0);
	}
	alpha *= color.a;
	gl_FragColor = vec4(result * alpha, alpha);
}`;

const UNIFORMS = [
	"picture",
	"pixel",
	"keyColor",
	"strength",
	"softness",
	"spill",
] as const;

interface KeyContext {
	gl: WebGL2RenderingContext;
	canvas: OffscreenCanvas;
	uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
}

function createContext(): KeyContext {
	const canvas = new OffscreenCanvas(16, 16);
	const gl = canvas.getContext("webgl2", {
		antialias: false,
		depth: false,
		powerPreference: "high-performance",
	});
	if (!gl) throw new Error(KEY_ERROR);

	const program = gl.createProgram();
	for (const [kind, source] of [
		[gl.VERTEX_SHADER, VERTEX_SOURCE],
		[gl.FRAGMENT_SHADER, FRAGMENT_SOURCE],
	] as const) {
		const shader = gl.createShader(kind);
		if (!shader) throw new Error(KEY_ERROR);
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
		gl.deleteShader(shader);
	}
	gl.bindAttribLocation(program, 0, "position");
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(KEY_ERROR);
	}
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
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

	const locate = (name: string) => gl.getUniformLocation(program, name);
	return {
		gl,
		canvas,
		uniforms: {
			picture: locate("picture"),
			pixel: locate("pixel"),
			keyColor: locate("keyColor"),
			strength: locate("strength"),
			softness: locate("softness"),
			spill: locate("spill"),
		},
	};
}

let context: KeyContext | null = null;

/**
 * Makes one color of a picture transparent, on the graphics card. The canvas
 * is reused, so it must be read before the next call.
 */
export function removeColor({
	source,
	key,
}: {
	source: OffscreenCanvas;
	key: ChromaKey;
}): OffscreenCanvas {
	if (!context || context.gl.isContextLost()) context = createContext();
	const { gl, canvas, uniforms } = context;
	const { width, height } = source;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;

	gl.texImage2D(
		gl.TEXTURE_2D,
		0,
		gl.RGBA,
		gl.RGBA,
		gl.UNSIGNED_BYTE,
		source,
	);
	gl.viewport(0, 0, width, height);
	gl.uniform1i(uniforms.picture, 0);
	gl.uniform2f(uniforms.pixel, 1 / width, 1 / height);
	gl.uniform3f(uniforms.keyColor, ...parseColor({ color: key.color }));
	gl.uniform1f(uniforms.strength, key.strength);
	gl.uniform1f(uniforms.softness, key.softness);
	gl.uniform1f(uniforms.spill, key.spill);
	gl.drawArrays(gl.TRIANGLES, 0, 3);
	return canvas;
}
