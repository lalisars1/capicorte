import {
	drawTextDecoration,
	setCanvasLetterSpacing,
	type TextCanvasContext,
} from "./layout";
import {
	getGlitchShift,
	getUnitProgress,
	TEXT_LOOPS,
	TEXT_TRANSITIONS,
	type TextMotion,
	type TextMotionLevel,
	type TextUnitState,
} from "./motion";
import {
	drawMeasuredTextLayout,
	drawTextBackground,
	type MeasuredTextLayout,
	type ResolvedTextBackgroundLike,
} from "./primitives";
import type { TextStyle } from "./style";

const MAX_SOLID_SHADOW_STEPS = 32;
const GLITCH_COLORS = ["#00e5ff", "#ff1f5a"];
// Written from right to left: cutting a line into letters would mix them up
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufefc]/;

/** A letter, a word or a whole line, always drawn in one piece. */
interface TextUnit {
	text: string;
	x: number;
	y: number;
	width: number;
	/** Up to the next piece of the line, for what is drawn under the text. */
	advance: number;
	line: number;
	letter: number;
	word: number;
	wordX: number;
	wordWidth: number;
}

interface PlacedUnit extends TextUnit {
	states: Array<{ state: TextUnitState; pivotX: number; pivotY: number }>;
}

let segmenter: Intl.Segmenter | null = null;
function splitLetters(text: string): string[] {
	segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
	return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

/** Expects the font of the layout to be set, with the text aligned to the left. */
function splitLayout({
	ctx,
	layout,
	level,
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextLayout;
	level: TextMotionLevel;
}): TextUnit[] {
	const units: TextUnit[] = [];
	let letter = 0;
	let word = 0;

	layout.lines.forEach((line, lineIndex) => {
		const lineWidth = layout.lineMetrics[lineIndex].width;
		const startX =
			layout.textAlign === "left"
				? 0
				: layout.textAlign === "right"
					? -lineWidth
					: -lineWidth / 2;
		const y =
			lineIndex * layout.lineHeightPx - layout.block.visualCenterOffset;
		if (level === "block" || RIGHT_TO_LEFT.test(line)) {
			if (!line.trim()) return;
			units.push({
				text: line,
				x: startX,
				y,
				width: lineWidth,
				advance: lineWidth,
				line: lineIndex,
				letter: letter++,
				word: word++,
				wordX: startX,
				wordWidth: lineWidth,
			});
			return;
		}

		// Measured from the start of the line to keep the kerning of the font
		const widthUntil = (end: number) =>
			end === 0 ? 0 : ctx.measureText(line.slice(0, end)).width;
		for (const match of line.matchAll(/\S+/g)) {
			const wordX = startX + widthUntil(match.index);
			const wordWidth =
				startX + widthUntil(match.index + match[0].length) - wordX;
			let offset = match.index;
			const pieces = level === "word" ? [match[0]] : splitLetters(match[0]);
			for (const text of pieces) {
				const from = widthUntil(offset);
				offset += text.length;
				const width = widthUntil(offset) - from;
				units.push({
					text,
					x: startX + from,
					y,
					width,
					advance: width,
					line: lineIndex,
					letter: letter++,
					word,
					wordX,
					wordWidth,
				});
			}
			word++;
		}
	});
	units.forEach((unit, index) => {
		const next = units[index + 1];
		if (next?.line === unit.line) unit.advance = next.x - unit.x;
	});
	return units;
}

const STILL: TextUnitState = {
	x: 0,
	y: 0,
	scaleX: 1,
	scaleY: 1,
	rotate: 0,
	opacity: 1,
	blur: 0,
};

function getLevel({ motion }: { motion: TextMotion | null }): TextMotionLevel {
	const levels: TextMotionLevel[] = [];
	if (motion?.transition) {
		levels.push(TEXT_TRANSITIONS[motion.transition.type].level);
	}
	if (motion?.loop) levels.push(TEXT_LOOPS[motion.loop.type].level);
	if (levels.includes("letter")) return "letter";
	return levels.includes("word") ? "word" : "block";
}

function placeUnits({
	units,
	motion,
}: {
	units: TextUnit[];
	motion: TextMotion | null;
}): PlacedUnit[] {
	const last = units.at(-1);
	const totals: Record<TextMotionLevel, number> = {
		letter: (last?.letter ?? 0) + 1,
		word: (last?.word ?? 0) + 1,
		block: 1,
	};
	const locate = (unit: TextUnit, level: TextMotionLevel) => {
		if (level === "letter") {
			return {
				index: unit.letter,
				pivotX: unit.x + unit.width / 2,
				pivotY: unit.y,
			};
		}
		if (level === "word") {
			return {
				index: unit.word,
				pivotX: unit.wordX + unit.wordWidth / 2,
				pivotY: unit.y,
			};
		}
		return { index: 0, pivotX: 0, pivotY: 0 };
	};

	return units.map((unit) => {
		const states: PlacedUnit["states"] = [];
		if (motion?.loop) {
			const { type, ...timing } = motion.loop;
			const { level, resolve } = TEXT_LOOPS[type];
			const { index, pivotX, pivotY } = locate(unit, level);
			const state = resolve({ ...timing, index, count: totals[level] });
			states.push({ state: { ...STILL, ...state }, pivotX, pivotY });
		}
		if (motion?.transition) {
			const { type, progress, isLeaving } = motion.transition;
			const { level, share, resolve } = TEXT_TRANSITIONS[type];
			const { index, pivotX, pivotY } = locate(unit, level);
			const state = resolve({
				progress: getUnitProgress({
					progress,
					isLeaving,
					share,
					index,
					count: totals[level],
				}),
				index,
				text: unit.text,
			});
			states.push({ state: { ...STILL, ...state }, pivotX, pivotY });
		}
		return { ...unit, states };
	});
}

function applyState({
	ctx,
	states,
	fontSize,
	canvasScale,
}: {
	ctx: TextCanvasContext;
	states: PlacedUnit["states"];
	fontSize: number;
	canvasScale: number;
}) {
	for (const { state, pivotX, pivotY } of states) {
		ctx.translate(pivotX + state.x * fontSize, pivotY + state.y * fontSize);
		ctx.rotate((state.rotate * Math.PI) / 180);
		ctx.scale(state.scaleX, state.scaleY);
		ctx.translate(-pivotX, -pivotY);
		ctx.globalAlpha *= state.opacity;
		const blur = state.blur * fontSize * canvasScale;
		if (blur > 0.1) ctx.filter = `blur(${blur}px)`;
	}
}

function paintUnit({
	ctx,
	unit,
	layout,
	kind,
	color,
	isRecolored,
	canvasScale,
	lineWidth,
}: {
	ctx: TextCanvasContext;
	unit: PlacedUnit;
	layout: MeasuredTextLayout;
	kind: "fill" | "stroke";
	color: string | CanvasGradient;
	isRecolored: boolean;
	canvasScale: number;
	lineWidth: number;
}) {
	const { states } = unit;
	if (states.some(({ state }) => state.opacity <= 0 || state.scaleY === 0)) {
		return;
	}
	const fontSize = layout.scaledFontSize;
	const text = states.find(({ state }) => state.text)?.state.text ?? unit.text;
	const ownColor = states.find(({ state }) => state.color)?.state.color;
	const paint = (isRecolored && ownColor) || color;

	ctx.save();
	if (states.some(({ state }) => state.isClipped)) {
		ctx.beginPath();
		ctx.rect(
			unit.x - fontSize,
			unit.y - fontSize * 0.65,
			unit.width + fontSize * 2,
			fontSize * 1.3,
		);
		ctx.clip();
	}
	applyState({ ctx, states, fontSize, canvasScale });
	if (kind === "stroke") {
		ctx.strokeStyle = paint;
		ctx.lineWidth = lineWidth;
		ctx.strokeText(text, unit.x, unit.y);
	} else {
		ctx.fillStyle = paint;
		ctx.fillText(text, unit.x, unit.y);
		ctx.translate(unit.x, 0);
		drawTextDecoration({
			ctx,
			textDecoration: layout.textDecoration,
			lineWidth: unit.advance,
			lineY: unit.y,
			metrics: layout.lineMetrics[unit.line],
			scaledFontSize: fontSize,
			textAlign: "left",
		});
	}
	ctx.restore();
}

/** The background goes along with what moves the whole text. */
function getBackgroundStates({
	motion,
}: {
	motion: TextMotion | null;
}): PlacedUnit["states"] {
	const whole = placeUnits({
		units: [
			{
				text: "",
				x: 0,
				y: 0,
				width: 0,
				advance: 0,
				line: 0,
				letter: 0,
				word: 0,
				wordX: 0,
				wordWidth: 0,
			},
		],
		motion: {
			transition:
				motion?.transition &&
				TEXT_TRANSITIONS[motion.transition.type].level === "block"
					? motion.transition
					: null,
			loop:
				motion?.loop && TEXT_LOOPS[motion.loop.type].level === "block"
					? motion.loop
					: null,
		},
	})[0].states;
	const transition = motion?.transition;
	if (transition && TEXT_TRANSITIONS[transition.type].level !== "block") {
		const opacity = Math.min(1, transition.progress * 4);
		whole.push({ state: { ...STILL, opacity }, pivotX: 0, pivotY: 0 });
	}
	return whole;
}

let scratch: OffscreenCanvas | null = null;

/** An empty canvas like the one of `ctx`, to blur a whole text at once. */
function getScratch({ ctx }: { ctx: TextCanvasContext }) {
	const { width, height } = ctx.canvas;
	scratch ??= new OffscreenCanvas(width, height);
	// Setting the size also clears the canvas and its state
	scratch.width = width;
	scratch.height = height;
	return scratch.getContext("2d");
}

export function drawStyledText({
	ctx,
	layout,
	textColor,
	background,
	backgroundColor,
	textBaseline = "middle",
	style,
	motion,
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextLayout;
	textColor: string;
	background: ResolvedTextBackgroundLike;
	backgroundColor: string;
	textBaseline?: CanvasTextBaseline;
	style: TextStyle | null;
	motion: TextMotion | null;
}): void {
	if (!style && !motion) {
		drawMeasuredTextLayout({
			ctx,
			layout,
			textColor,
			background,
			backgroundColor,
			textBaseline,
		});
		return;
	}

	const fontSize = layout.scaledFontSize;
	const percent = fontSize / 100;
	const matrix = ctx.getTransform();
	// Blur ignores the transformation of the canvas
	const canvasScale = Math.sqrt(
		Math.abs(matrix.a * matrix.d - matrix.b * matrix.c),
	);

	ctx.save();
	applyState({
		ctx,
		states: getBackgroundStates({ motion }),
		fontSize,
		canvasScale,
	});
	drawTextBackground({ ctx, layout, background, backgroundColor });
	ctx.restore();

	ctx.save();
	prepareFont({ ctx, layout, textBaseline });
	const units = placeUnits({
		units: splitLayout({ ctx, layout, level: getLevel({ motion }) }),
		motion,
	});
	const strokeWidth = (style?.stroke?.width ?? 0) * percent;
	const isFilled = (style?.isFilled ?? true) || !style?.stroke;

	const paint = ({
		target,
		kind,
		color,
		isRecolored = true,
	}: {
		target: TextCanvasContext;
		kind: "fill" | "stroke";
		color: string | CanvasGradient;
		/** Lets each letter have the color of the movement. */
		isRecolored?: boolean;
	}) => {
		for (const unit of units) {
			paintUnit({
				ctx: target,
				unit,
				layout,
				kind,
				color,
				isRecolored,
				canvasScale,
				// Half of it is under the letter
				lineWidth: isFilled ? strokeWidth * 2 : strokeWidth,
			});
		}
	};
	const paintSilhouette = (target: TextCanvasContext, color: string) => {
		if (strokeWidth > 0) {
			paint({ target, kind: "stroke", color, isRecolored: false });
		}
		if (isFilled) paint({ target, kind: "fill", color, isRecolored: false });
	};
	const paintBlurred = ({
		color,
		blur,
		x = 0,
		y = 0,
		times = 1,
	}: {
		color: string;
		blur: number;
		x?: number;
		y?: number;
		times?: number;
	}) => {
		const layer = getScratch({ ctx });
		if (!layer) return;
		layer.setTransform(matrix);
		prepareFont({ ctx: layer, layout, textBaseline });
		paintSilhouette(layer, color);
		ctx.save();
		ctx.resetTransform();
		if (blur > 0) ctx.filter = `blur(${blur * canvasScale}px)`;
		for (let time = 0; time < times; time++) {
			ctx.drawImage(
				layer.canvas,
				matrix.a * x + matrix.c * y,
				matrix.b * x + matrix.d * y,
			);
		}
		ctx.restore();
	};

	if (style?.shadow) {
		const { type, color } = style.shadow;
		const x = style.shadow.x * percent;
		const y = style.shadow.y * percent;
		if (type === "soft") {
			paintBlurred({ color, blur: (style.shadow.blur * percent) / 2, x, y });
		} else {
			const steps = Math.min(
				MAX_SOLID_SHADOW_STEPS,
				Math.max(1, Math.ceil(Math.hypot(x, y) * canvasScale)),
			);
			for (let step = steps; step > 0; step--) {
				ctx.save();
				ctx.translate((x * step) / steps, (y * step) / steps);
				paintSilhouette(ctx, color);
				ctx.restore();
			}
		}
	}
	if (style?.glow && style.glow.size > 0) {
		const blur = (style.glow.size * percent) / 2;
		paintBlurred({ color: style.glow.color, blur, times: 2 });
		paintBlurred({ color: style.glow.color, blur: blur / 4 });
	}
	if (motion?.loop?.type === "glitch") {
		const shift = getGlitchShift({ seconds: motion.loop.seconds }) * fontSize;
		GLITCH_COLORS.forEach((color, index) => {
			ctx.save();
			ctx.translate(index === 0 ? -shift : shift, 0);
			paintSilhouette(ctx, color);
			ctx.restore();
		});
	}
	if (style?.stroke && strokeWidth > 0) {
		paint({
			target: ctx,
			kind: "stroke",
			color: style.stroke.color,
			isRecolored: !isFilled,
		});
	}
	if (isFilled) {
		let color: string | CanvasGradient = textColor;
		if (style?.gradientColor) {
			const halfHeight = layout.block.height / 2;
			color = ctx.createLinearGradient(0, -halfHeight, 0, halfHeight);
			color.addColorStop(0, textColor);
			color.addColorStop(1, style.gradientColor);
		}
		paint({ target: ctx, kind: "fill", color });
	}
	ctx.restore();
}

function prepareFont({
	ctx,
	layout,
	textBaseline,
}: {
	ctx: TextCanvasContext;
	layout: MeasuredTextLayout;
	textBaseline: CanvasTextBaseline;
}) {
	ctx.font = layout.fontString;
	ctx.textAlign = "left";
	ctx.textBaseline = textBaseline;
	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	setCanvasLetterSpacing({ ctx, letterSpacingPx: layout.letterSpacing });
}
