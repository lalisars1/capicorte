import type { ParamValues } from "@/params";

/** Sizes are a percentage of the font size, so they follow the text. */
export interface TextStyle {
	isFilled: boolean;
	gradientColor: string | null;
	stroke: { color: string; width: number } | null;
	glow: { color: string; size: number } | null;
	shadow: {
		type: "soft" | "solid";
		color: string;
		x: number;
		y: number;
		blur: number;
	} | null;
}

/** Null for a plain text, the only kind that older projects have. */
export function readTextStyle({
	params,
}: {
	params: ParamValues;
}): TextStyle | null {
	const number = (key: string, fallback: number) => {
		const value = params[key];
		return typeof value === "number" ? value : fallback;
	};
	const color = (key: string, fallback: string) => {
		const value = params[key];
		return typeof value === "string" ? value : fallback;
	};
	const shadowType = params["shadow.type"];
	const style: TextStyle = {
		isFilled: params["fill.enabled"] !== false,
		gradientColor:
			params["gradient.enabled"] === true
				? color("gradient.color", "#ff4d8d")
				: null,
		stroke:
			params["stroke.enabled"] === true
				? { color: color("stroke.color", "#000000"), width: number("stroke.width", 8) }
				: null,
		glow:
			params["glow.enabled"] === true
				? { color: color("glow.color", "#00c8ff"), size: number("glow.size", 35) }
				: null,
		shadow:
			shadowType === "soft" || shadowType === "solid"
				? {
						type: shadowType,
						color: color("shadow.color", "#000000"),
						x: number("shadow.x", 6),
						y: number("shadow.y", 6),
						blur: number("shadow.blur", 10),
					}
				: null,
	};
	const isPlain =
		style.isFilled &&
		!style.gradientColor &&
		!style.stroke &&
		!style.glow &&
		!style.shadow;
	return isPlain ? null : style;
}
