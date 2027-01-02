/**
 * Follows a marked area from picture to picture by looking for the spot that
 * resembles it most. Everything runs on small copies of the picture, cut so
 * that the object always has about the same size in them.
 */

export interface TrackedBox {
	/** Center and size, in pixels of the video */
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * Cuts a `width` × `height` piece (RGBA) out of the picture, centered on x/y.
 * Each of its pixels covers `pixelSize` pixels of the video.
 */
export type PictureSampler = (args: {
	x: number;
	y: number;
	width: number;
	height: number;
	pixelSize: number;
}) => Uint8ClampedArray;

export type TrackResult =
	| { status: "found"; box: TrackedBox }
	/** Hidden or blurred for a moment: no position for this picture */
	| { status: "hidden" }
	| { status: "lost" };

interface Patch {
	width: number;
	height: number;
	/** Three values (RGB) per pixel */
	data: Float32Array;
}

interface Template {
	width: number;
	height: number;
	/** Weighted pixels, each color with an average of zero */
	values: Float32Array;
	weights: Float32Array;
	totalWeight: number;
	contrast: number;
}

const TEMPLATE_SIZE = 40;
const MIN_TEMPLATE_SIDE = 10;
/** How far the object can move between two pictures, in object sizes */
const SEARCH_REACH = 1.4;
const MIN_CONTRAST = 5;
const FOUND_SCORE = 0.6;
/** After being hidden, the object has to be recognized with more certainty */
const FOUND_AGAIN_SCORE = 0.72;
const LEARN_SCORE = 0.75;
const LEARN_RATE = 0.12;
const MAX_HIDDEN_SECONDS = 1;
const SCALE_STEPS = [0.92, 0.96, 1, 1.04, 1.08];
const DISTANCE_PENALTY = 0.12;

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function toPatch({
	rgba,
	width,
	height,
}: {
	rgba: Uint8ClampedArray;
	width: number;
	height: number;
}): Patch {
	const data = new Float32Array(width * height * 3);
	for (let from = 0, to = 0; to < data.length; from += 4, to += 3) {
		data[to] = rgba[from];
		data[to + 1] = rgba[from + 1];
		data[to + 2] = rgba[from + 2];
	}
	return { width, height, data };
}

function halve({ patch }: { patch: Patch }): Patch {
	const width = patch.width >> 1;
	const height = patch.height >> 1;
	const data = new Float32Array(width * height * 3);
	const row = patch.width * 3;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const from = y * 2 * row + x * 6;
			const to = (y * width + x) * 3;
			for (let c = 0; c < 3; c++) {
				data[to + c] =
					(patch.data[from + c] +
						patch.data[from + 3 + c] +
						patch.data[from + row + c] +
						patch.data[from + row + 3 + c]) /
					4;
			}
		}
	}
	return { width, height, data };
}

/** Reads a piece at a position between pixels, optionally larger or smaller. */
function cut({
	patch,
	centerX,
	centerY,
	width,
	height,
	spacing = 1,
}: {
	patch: Patch;
	centerX: number;
	centerY: number;
	width: number;
	height: number;
	spacing?: number;
}): Patch {
	const data = new Float32Array(width * height * 3);
	const row = patch.width * 3;
	let to = 0;
	for (let j = 0; j < height; j++) {
		const y = clamp(
			centerY + (j - (height - 1) / 2) * spacing,
			0,
			patch.height - 1.001,
		);
		const top = Math.floor(y);
		const fy = y - top;
		for (let i = 0; i < width; i++) {
			const x = clamp(
				centerX + (i - (width - 1) / 2) * spacing,
				0,
				patch.width - 1.001,
			);
			const left = Math.floor(x);
			const fx = x - left;
			const from = top * row + left * 3;
			for (let c = 0; c < 3; c++) {
				const a = patch.data[from + c];
				const b = patch.data[from + 3 + c];
				const d = patch.data[from + row + c];
				const e = patch.data[from + row + 3 + c];
				data[to++] =
					(a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy;
			}
		}
	}
	return { width, height, data };
}

/** The middle counts more than the corners, which often show the background. */
function buildWeights({
	width,
	height,
}: {
	width: number;
	height: number;
}): Float32Array {
	const weights = new Float32Array(width * height);
	for (let y = 0; y < height; y++) {
		const v = ((y + 0.5) / height) * 2 - 1;
		for (let x = 0; x < width; x++) {
			const u = ((x + 0.5) / width) * 2 - 1;
			weights[y * width + x] = Math.exp(-1.3 * (u * u + v * v));
		}
	}
	return weights;
}

function buildTemplate({ patch }: { patch: Patch }): Template {
	const { width, height, data } = patch;
	const weights = buildWeights({ width, height });
	const values = new Float32Array(data.length);
	let totalWeight = 0;
	for (const weight of weights) totalWeight += weight;
	let energy = 0;
	for (let c = 0; c < 3; c++) {
		let mean = 0;
		for (let i = 0; i < weights.length; i++) {
			mean += weights[i] * data[i * 3 + c];
		}
		mean /= totalWeight;
		for (let i = 0; i < weights.length; i++) {
			const difference = data[i * 3 + c] - mean;
			values[i * 3 + c] = weights[i] * difference;
			energy += weights[i] * difference * difference;
		}
	}
	return {
		width,
		height,
		values,
		weights,
		totalWeight,
		contrast: Math.sqrt(energy),
	};
}

/**
 * How alike they are, from -1 to 1, whatever the brightness of the light. With
 * a second template of the same size, the better of the two.
 */
function compare({
	patch,
	left,
	top,
	template,
	other = template,
}: {
	patch: Patch;
	left: number;
	top: number;
	template: Template;
	other?: Template;
}): number {
	const { data } = patch;
	const { width, height, values, weights, totalWeight, contrast } = template;
	const otherValues = other.values;
	let product = 0;
	let otherProduct = 0;
	let r = 0;
	let g = 0;
	let b = 0;
	let squares = 0;
	let at = 0;
	for (let y = 0; y < height; y++) {
		let from = ((top + y) * patch.width + left) * 3;
		for (let x = 0; x < width; x++, at++, from += 3) {
			const weight = weights[at];
			const red = data[from];
			const green = data[from + 1];
			const blue = data[from + 2];
			product +=
				values[at * 3] * red +
				values[at * 3 + 1] * green +
				values[at * 3 + 2] * blue;
			otherProduct +=
				otherValues[at * 3] * red +
				otherValues[at * 3 + 1] * green +
				otherValues[at * 3 + 2] * blue;
			r += weight * red;
			g += weight * green;
			b += weight * blue;
			squares += weight * (red * red + green * green + blue * blue);
		}
	}
	const energy = squares - (r * r + g * g + b * b) / totalWeight;
	// A plain area has nothing to compare, only noise
	const floor = totalWeight * MIN_CONTRAST;
	return (
		Math.max(product / contrast, otherProduct / other.contrast) /
		Math.sqrt(Math.max(energy, floor))
	);
}

/** Top of the curve through three neighbors, as an offset from the middle one. */
function findPeak(before: number, middle: number, after: number): number {
	const bend = before - 2 * middle + after;
	if (bend >= 0) return 0;
	return clamp((0.5 * (before - after)) / bend, -0.5, 0.5);
}

export class ObjectTracker {
	private readonly columns: number;
	private readonly rows: number;
	private readonly reach: number;
	private readonly first: Template;
	private readonly firstHalf: Template;
	private recentPixels: Patch;
	private recent: Template;
	private recentHalf: Template;
	private box: TrackedBox;
	private velocity = { x: 0, y: 0 };
	private lastFoundAt: number;
	private isHidden = false;

	private constructor({
		box,
		time,
		pixels,
	}: {
		box: TrackedBox;
		time: number;
		pixels: Patch;
	}) {
		this.box = box;
		this.lastFoundAt = time;
		this.columns = pixels.width;
		this.rows = pixels.height;
		this.reach =
			Math.ceil((Math.max(this.columns, this.rows) * SEARCH_REACH) / 2) * 2;
		this.recentPixels = pixels;
		this.first = buildTemplate({ patch: pixels });
		this.firstHalf = buildTemplate({ patch: halve({ patch: pixels }) });
		this.recent = this.first;
		this.recentHalf = this.firstHalf;
	}

	/** Null when the area is too plain to be recognized again. */
	static start({
		box,
		time,
		sample,
	}: {
		box: TrackedBox;
		time: number;
		sample: PictureSampler;
	}): ObjectTracker | null {
		const ratio = TEMPLATE_SIZE / Math.max(box.width, box.height);
		const toSide = (size: number) =>
			Math.round(Math.max(MIN_TEMPLATE_SIDE, size * ratio) / 2) * 2;
		const width = toSide(box.width);
		const height = toSide(box.height);
		const pixels = toPatch({
			rgba: sample({
				x: box.x,
				y: box.y,
				width,
				height,
				pixelSize: 1 / ratio,
			}),
			width,
			height,
		});
		const tracker = new ObjectTracker({ box, time, pixels });
		// The half-size copy evens out the grain of the video
		const { contrast, totalWeight } = tracker.firstHalf;
		const deviation = contrast / Math.sqrt(totalWeight);
		return deviation < MIN_CONTRAST ? null : tracker;
	}

	/** Pixels of the video in one pixel of the small copy. */
	private get pixelSize(): number {
		return Math.max(this.box.width, this.box.height) / TEMPLATE_SIZE;
	}

	next({
		time,
		frameWidth,
		frameHeight,
		sample,
	}: {
		time: number;
		frameWidth: number;
		frameHeight: number;
		sample: PictureSampler;
	}): TrackResult {
		const elapsed = time - this.lastFoundAt;
		const { pixelSize } = this;
		// One pixel more on each side for reading between pixels
		const width = this.columns + this.reach * 2 + 2;
		const height = this.rows + this.reach * 2 + 2;
		const maxGuess = this.reach * pixelSize;
		const guess = {
			x: this.box.x + clamp(this.velocity.x * elapsed, -maxGuess, maxGuess),
			y: this.box.y + clamp(this.velocity.y * elapsed, -maxGuess, maxGuess),
		};
		const area = toPatch({
			rgba: sample({ ...guess, width, height, pixelSize }),
			width,
			height,
		});

		const match = this.search({ area });
		const wanted = this.isHidden ? FOUND_AGAIN_SCORE : FOUND_SCORE;
		if (match.score < wanted) {
			return this.miss({ elapsed });
		}

		const spacing = this.measureSize({ area, match });
		const x = guess.x + (match.x - (width - 1) / 2) * pixelSize;
		const y = guess.y + (match.y - (height - 1) / 2) * pixelSize;
		if (x < 0 || y < 0 || x > frameWidth || y > frameHeight) {
			return { status: "lost" };
		}

		if (match.score > LEARN_SCORE) {
			this.learn({ area, match, spacing });
		}
		if (elapsed > 0) {
			const keep = this.isHidden ? 0 : 0.5;
			this.velocity = {
				x: this.velocity.x * keep + ((x - this.box.x) / elapsed) * (1 - keep),
				y: this.velocity.y * keep + ((y - this.box.y) / elapsed) * (1 - keep),
			};
		}
		this.box = {
			x,
			y,
			width: this.box.width * spacing,
			height: this.box.height * spacing,
		};
		this.lastFoundAt = time;
		this.isHidden = false;
		return { status: "found", box: this.box };
	}

	private miss({ elapsed }: { elapsed: number }): TrackResult {
		this.isHidden = true;
		return elapsed > MAX_HIDDEN_SECONDS
			? { status: "lost" }
			: { status: "hidden" };
	}

	private search({ area }: { area: Patch }): {
		x: number;
		y: number;
		score: number;
	} {
		const half = halve({ patch: area });
		const columns = half.width - this.firstHalf.width;
		const rows = half.height - this.firstHalf.height;
		const middleX = columns / 2;
		const middleY = rows / 2;
		let best = { left: 0, top: 0, score: -2 };
		for (let top = 0; top <= rows; top++) {
			for (let left = 0; left <= columns; left++) {
				const distance =
					((left - middleX) ** 2 + (top - middleY) ** 2) /
					(middleX * middleX + middleY * middleY);
				const score =
					compare({
						patch: half,
						left,
						top,
						template: this.recentHalf,
						other: this.firstHalf,
					}) -
					DISTANCE_PENALTY * distance;
				if (score > best.score) best = { left, top, score };
			}
		}

		const around = { left: best.left * 2, top: best.top * 2 };
		const recent = this.refine({ area, around, template: this.recent });
		if (this.recent === this.first) return recent;
		// The first picture keeps the position from sliding away little by little
		const first = this.refine({ area, around, template: this.first });
		const trust = clamp((first.score - 0.5) / 0.3, 0, 1);
		return {
			x: recent.x + (first.x - recent.x) * trust,
			y: recent.y + (first.y - recent.y) * trust,
			score: Math.max(recent.score, first.score),
		};
	}

	private refine({
		area,
		around,
		template,
	}: {
		area: Patch;
		around: { left: number; top: number };
		template: Template;
	}): { x: number; y: number; score: number } {
		const maxLeft = area.width - template.width;
		const maxTop = area.height - template.height;
		const scoreAt = (left: number, top: number) =>
			compare({
				patch: area,
				left: clamp(left, 0, maxLeft),
				top: clamp(top, 0, maxTop),
				template,
			});
		let best = { left: around.left, top: around.top, score: -2 };
		for (let top = around.top - 3; top <= around.top + 3; top++) {
			for (let left = around.left - 3; left <= around.left + 3; left++) {
				const score = scoreAt(left, top);
				if (score > best.score) best = { left, top, score };
			}
		}
		const { left, top, score } = best;
		return {
			x:
				left +
				findPeak(scoreAt(left - 1, top), score, scoreAt(left + 1, top)) +
				(template.width - 1) / 2,
			y:
				top +
				findPeak(scoreAt(left, top - 1), score, scoreAt(left, top + 1)) +
				(template.height - 1) / 2,
			score,
		};
	}

	/** How much larger or smaller than before the object is. */
	private measureSize({
		area,
		match,
	}: {
		area: Patch;
		match: { x: number; y: number };
	}): number {
		const scores = SCALE_STEPS.map((spacing) => {
			const patch = cut({
				patch: area,
				centerX: match.x,
				centerY: match.y,
				width: this.columns,
				height: this.rows,
				spacing,
			});
			const first = compare({ patch, left: 0, top: 0, template: this.first });
			const recent = compare({ patch, left: 0, top: 0, template: this.recent });
			const trust = clamp((first - 0.4) / 0.3, 0, 1);
			return first * trust + recent * (1 - trust);
		});
		const best = scores.indexOf(Math.max(...scores));
		const middle = clamp(best, 1, SCALE_STEPS.length - 2);
		const step = SCALE_STEPS[1] - SCALE_STEPS[0];
		const offset = findPeak(
			scores[middle - 1],
			scores[middle],
			scores[middle + 1],
		);
		const change = SCALE_STEPS[middle] + offset * step - 1;
		return 1 + change * 0.7;
	}

	private learn({
		area,
		match,
		spacing,
	}: {
		area: Patch;
		match: { x: number; y: number };
		spacing: number;
	}): void {
		const seen = cut({
			patch: area,
			centerX: match.x,
			centerY: match.y,
			width: this.columns,
			height: this.rows,
			spacing,
		});
		const data = new Float32Array(seen.data.length);
		for (let i = 0; i < data.length; i++) {
			data[i] =
				this.recentPixels.data[i] * (1 - LEARN_RATE) + seen.data[i] * LEARN_RATE;
		}
		this.recentPixels = { ...seen, data };
		this.recent = buildTemplate({ patch: this.recentPixels });
		this.recentHalf = buildTemplate({
			patch: halve({ patch: this.recentPixels }),
		});
	}
}
