/** Crop area as fractions of the image size. */
export interface CropRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };

interface Pixels {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

const EDGE_MASS_TO_TRIM = 0.02;
const PADDING = 0.05;
const MIN_SCALE = 0.4;
const AREA_PENALTY = 0.45;

/** How much each pixel stands out: detail, colour and contrast to the border. */
function buildInterestMap({ data, width, height }: Pixels): Float32Array {
	const count = width * height;
	const luma = new Float32Array(count);
	const border = [0, 0, 0];
	let borderCount = 0;
	for (let i = 0; i < count; i++) {
		const r = data[i * 4];
		const g = data[i * 4 + 1];
		const b = data[i * 4 + 2];
		luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
		const x = i % width;
		const y = (i - x) / width;
		if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
			border[0] += r;
			border[1] += g;
			border[2] += b;
			borderCount++;
		}
	}
	for (let c = 0; c < 3; c++) border[c] /= borderCount;

	const interest = new Float32Array(count);
	let total = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = y * width + x;
			const r = data[i * 4];
			const g = data[i * 4 + 1];
			const b = data[i * 4 + 2];
			const dx = luma[i - (x > 0 ? 1 : 0)] - luma[i + (x < width - 1 ? 1 : 0)];
			const dy =
				luma[i - (y > 0 ? width : 0)] - luma[i + (y < height - 1 ? width : 0)];
			const edge = Math.min(1, Math.hypot(dx, dy) / 120);
			const contrast = Math.min(
				1,
				Math.hypot(r - border[0], g - border[1], b - border[2]) / 220,
			);
			const isSkin =
				r > 95 && g > 40 && b > 20 && r > g && g > b && r - b > 25 && r - b < 130;
			interest[i] = 0.45 * edge + 0.45 * contrast + (isSkin ? 0.25 : 0);
			total += interest[i];
		}
	}

	// Only what stands out from the average counts, which mutes backgrounds
	const mean = total / count;
	for (let i = 0; i < count; i++) interest[i] = Math.max(0, interest[i] - mean);
	return interest;
}

function trimRange({ sums }: { sums: Float32Array }): [number, number] {
	const total = sums.reduce((sum, value) => sum + value, 0);
	const limit = total * EDGE_MASS_TO_TRIM;
	let start = 0;
	let end = sums.length;
	for (let mass = 0; start < end - 1; start++) {
		mass += sums[start];
		if (mass > limit) break;
	}
	for (let mass = 0; end > start + 1; end--) {
		mass += sums[end - 1];
		if (mass > limit) break;
	}
	return [start / sums.length, end / sums.length];
}

function cropToSubject({
	interest,
	width,
	height,
}: {
	interest: Float32Array;
	width: number;
	height: number;
}): CropRect {
	const columns = new Float32Array(width);
	const rows = new Float32Array(height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const value = interest[y * width + x];
			columns[x] += value;
			rows[y] += value;
		}
	}
	const [left, right] = trimRange({ sums: columns });
	const [top, bottom] = trimRange({ sums: rows });
	const x = Math.max(0, left - PADDING);
	const y = Math.max(0, top - PADDING);
	return {
		x,
		y,
		width: Math.min(1, right + PADDING) - x,
		height: Math.min(1, bottom + PADDING) - y,
	};
}

function cropToAspect({
	interest,
	width,
	height,
	aspect,
}: {
	interest: Float32Array;
	width: number;
	height: number;
	aspect: number;
}): CropRect {
	const stride = width + 1;
	const integral = new Float64Array(stride * (height + 1));
	for (let y = 0; y < height; y++) {
		let row = 0;
		for (let x = 0; x < width; x++) {
			row += interest[y * width + x];
			integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
		}
	}
	const total = integral[integral.length - 1];
	const fullWidth = Math.min(width, height * aspect);
	const fullHeight = fullWidth / aspect;

	let best: CropRect = FULL_CROP;
	let bestScore = Number.NEGATIVE_INFINITY;
	for (let scale = 1; scale >= MIN_SCALE - 1e-6; scale -= 0.05) {
		const w = Math.max(1, Math.round(fullWidth * scale));
		const h = Math.max(1, Math.round(fullHeight * scale));
		for (let y = 0; y + h <= height; y += 1) {
			for (let x = 0; x + w <= width; x += 1) {
				const mass =
					integral[(y + h) * stride + x + w] -
					integral[y * stride + x + w] -
					integral[(y + h) * stride + x] +
					integral[y * stride + x];
				const offCenter =
					Math.abs(x + w / 2 - width / 2) / width +
					Math.abs(y + h / 2 - height / 2) / height;
				const score =
					(total > 0 ? mass / total : 0) -
					AREA_PENALTY * scale * scale -
					0.02 * offCenter;
				if (score > bestScore) {
					bestScore = score;
					// Exact proportions, the rounded ones only guide the search
					const exactWidth = (fullWidth * scale) / width;
					const exactHeight = (fullHeight * scale) / height;
					best = {
						x: Math.min(x / width, 1 - exactWidth),
						y: Math.min(y / height, 1 - exactHeight),
						width: exactWidth,
						height: exactHeight,
					};
				}
			}
		}
	}
	return best;
}

/**
 * Finds the crop that frames the subject. Expects a small version of the image
 * (about 160 px), with `aspect` as width / height or null for any shape.
 */
export function findAutoCrop({
	pixels,
	aspect,
}: {
	pixels: Pixels;
	aspect: number | null;
}): CropRect {
	const { width, height } = pixels;
	const interest = buildInterestMap(pixels);
	const hasSubject = interest.some((value) => value > 0.02);
	if (aspect !== null) return cropToAspect({ interest, width, height, aspect });
	return hasSubject ? cropToSubject({ interest, width, height }) : FULL_CROP;
}
