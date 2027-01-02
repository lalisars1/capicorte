import { getChannel, setChannel } from "@/animation";
import type {
	AnimationPropertyPath,
	ElementAnimations,
	ScalarAnimationKey,
	ScalarChannel,
} from "@/animation/types";
import { generateUUID } from "@/utils/id";
import { roundMediaTime } from "@/wasm";

/** Where the object is, measured from the middle of the project's picture. */
export interface MotionPoint {
	/** In ticks, from the start of the clip that follows the object */
	time: number;
	x: number;
	y: number;
	/** 1 is the size it had when it was marked */
	size: number;
}

/** How the clip sits next to the object at the first point. */
export interface FollowPose {
	offsetX: number;
	offsetY: number;
	scaleX: number;
	scaleY: number;
}

interface PoseKey {
	time: number;
	values: number[];
}

const MAX_SMOOTHING_SECONDS = 0.6;
/** Differences nobody sees, in pixels of the project and in scale */
const POSITION_TOLERANCE = 0.6;
const SCALE_TOLERANCE = 0.004;

const POSITION_PATHS = ["transform.positionX", "transform.positionY"] as const;
const SCALE_PATHS = ["transform.scaleX", "transform.scaleY"] as const;
export const MOTION_PATHS = [...POSITION_PATHS, ...SCALE_PATHS] as const;

/**
 * Fits a short straight line around each point. Unlike a plain average, this
 * does not fall behind at the beginning and the end.
 */
export function smoothMotion({
	points,
	smoothness,
	ticksPerSecond,
}: {
	points: MotionPoint[];
	/** From 0 to 100 */
	smoothness: number;
	ticksPerSecond: number;
}): MotionPoint[] {
	const spread =
		(smoothness / 100) ** 2 * MAX_SMOOTHING_SECONDS * ticksPerSecond;
	if (spread <= 0 || points.length < 3) return points;

	return points.map((point, index) => {
		const sums = { w: 0, t: 0, tt: 0 };
		const values = { x: [0, 0], y: [0, 0], size: [0, 0] };
		const add = (other: MotionPoint) => {
			const t = (other.time - point.time) / spread;
			const w = Math.exp(-0.5 * t * t);
			sums.w += w;
			sums.t += w * t;
			sums.tt += w * t * t;
			for (const key of ["x", "y", "size"] as const) {
				values[key][0] += w * other[key];
				values[key][1] += w * t * other[key];
			}
		};
		const limit = spread * 3;
		add(point);
		for (let i = index - 1; i >= 0; i--) {
			if (point.time - points[i].time > limit) break;
			add(points[i]);
		}
		for (let i = index + 1; i < points.length; i++) {
			if (points[i].time - point.time > limit) break;
			add(points[i]);
		}
		const divisor = sums.w * sums.tt - sums.t * sums.t;
		const at = ([sum, slope]: number[]) =>
			divisor > 1e-6
				? (sums.tt * sum - sums.t * slope) / divisor
				: sum / sums.w;
		return {
			time: point.time,
			x: at(values.x),
			y: at(values.y),
			size: Math.max(0.01, at(values.size)),
		};
	});
}

/** Leaves out what a straight line between the other keys already shows. */
export function reduceKeys({
	keys,
	tolerance,
}: {
	keys: PoseKey[];
	tolerance: number;
}): PoseKey[] {
	if (keys.length < 3) return keys;
	const isKept = new Uint8Array(keys.length);
	isKept[0] = 1;
	isKept[keys.length - 1] = 1;
	const ranges: Array<[number, number]> = [[0, keys.length - 1]];
	for (let range = ranges.pop(); range; range = ranges.pop()) {
		const [from, to] = range;
		const a = keys[from];
		const b = keys[to];
		let worst = tolerance;
		let worstAt = -1;
		for (let i = from + 1; i < to; i++) {
			const progress = (keys[i].time - a.time) / (b.time - a.time);
			const difference = Math.max(
				...keys[i].values.map((value, n) =>
					Math.abs(value - (a.values[n] + (b.values[n] - a.values[n]) * progress)),
				),
			);
			if (difference > worst) {
				worst = difference;
				worstAt = i;
			}
		}
		if (worstAt === -1) continue;
		isKept[worstAt] = 1;
		ranges.push([from, worstAt], [worstAt, to]);
	}
	return keys.filter((_, index) => isKept[index] === 1);
}

function writeKeys({
	animations,
	path,
	keys,
	valueIndex,
}: {
	animations: ElementAnimations | undefined;
	path: AnimationPropertyPath;
	keys: PoseKey[];
	valueIndex: number;
}): ElementAnimations | undefined {
	const start = keys[0].time;
	const current = getChannel({ animations, propertyPath: path });
	const earlier = ((current?.keys ?? []) as ScalarAnimationKey[]).filter(
		(key) => key.time < start,
	);
	const channel: ScalarChannel = {
		keys: [
			...earlier,
			...keys.map(({ time, values }) => ({
				id: generateUUID(),
				time: roundMediaTime({ time }),
				value: values[valueIndex],
				segmentToNext: "linear" as const,
				tangentMode: "flat" as const,
			})),
		],
	};
	return setChannel({ animations, propertyPath: path, channel });
}

/**
 * Moves the clip along with the object from the first point on. Keyframes from
 * before that moment stay as they are.
 */
export function buildFollowAnimations({
	animations,
	points,
	pose,
	smoothness,
	followSize,
	ticksPerSecond,
}: {
	animations: ElementAnimations | undefined;
	points: MotionPoint[];
	pose: FollowPose;
	smoothness: number;
	followSize: boolean;
	ticksPerSecond: number;
}): ElementAnimations | undefined {
	const path = smoothMotion({ points, smoothness, ticksPerSecond });
	const firstSize = path[0].size;
	// The distance grows with the object, so a name stays above a head that
	// comes closer
	const positions = reduceKeys({
		keys: path.map(({ time, x, y, size }) => ({
			time,
			values: [
				x + (pose.offsetX * size) / firstSize,
				y + (pose.offsetY * size) / firstSize,
			],
		})),
		tolerance: POSITION_TOLERANCE,
	});
	let next = animations;
	POSITION_PATHS.forEach((propertyPath, valueIndex) => {
		next = writeKeys({
			animations: next,
			path: propertyPath,
			keys: positions,
			valueIndex,
		});
	});
	if (!followSize) return next;

	const scales = reduceKeys({
		keys: path.map(({ time, size }) => ({
			time,
			values: [
				(pose.scaleX * size) / firstSize,
				(pose.scaleY * size) / firstSize,
			],
		})),
		tolerance:
			SCALE_TOLERANCE *
			Math.max(Math.abs(pose.scaleX), Math.abs(pose.scaleY)),
	});
	SCALE_PATHS.forEach((propertyPath, valueIndex) => {
		next = writeKeys({
			animations: next,
			path: propertyPath,
			keys: scales,
			valueIndex,
		});
	});
	return next;
}
