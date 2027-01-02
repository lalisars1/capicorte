import { describe, expect, test } from "bun:test";
import { getBuiltInElementParams } from "@/params/registry";
import type { TextElement } from "@/timeline";
import {
	getUnitProgress,
	resolveTextMotion,
	TEXT_LOOPS,
	TEXT_TRANSITIONS,
	withoutTextMotion,
} from "../motion";
import { TEXT_PRESET_GROUPS } from "../presets";
import { readTextStyle } from "../style";

const definitions = getBuiltInElementParams({ type: "text" });
const optionsOf = (key: string) => {
	const param = definitions.find((definition) => definition.key === key);
	return param?.type === "select"
		? param.options.map((option) => String(option.value))
		: [];
};

describe("text motion", () => {
	test("a text without movement keeps the same picture", () => {
		expect(
			resolveTextMotion({ params: {}, seconds: 0, duration: 5 }),
		).toBeNull();
		const params = { "animation.in": "rise", "animation.out": "fade" };
		expect(
			resolveTextMotion({ params, seconds: 2, duration: 5 }),
		).toBeNull();
	});

	test("comes in at the start and leaves at the end", () => {
		const params = {
			"animation.in": "rise",
			"animation.inDuration": 1,
			"animation.out": "fade",
			"animation.outDuration": 0.5,
		};
		const at = (seconds: number) =>
			resolveTextMotion({ params, seconds, duration: 5 })?.transition;
		expect(at(0.25)).toEqual({ type: "rise", progress: 0.25, isLeaving: false });
		expect(at(4.75)).toEqual({ type: "fade", progress: 0.5, isLeaving: true });
	});

	test("both fit in a short clip", () => {
		const params = {
			"animation.in": "rise",
			"animation.inDuration": 3,
			"animation.out": "fade",
			"animation.outDuration": 1,
		};
		const at = (seconds: number) =>
			resolveTextMotion({ params, seconds, duration: 2 })?.transition;
		expect(at(0.75)?.progress).toBe(0.5);
		expect(at(1.75)?.progress).toBe(0.5);
	});

	test("every letter starts out of sight and ends in place", () => {
		for (const [type, { share, resolve }] of Object.entries(TEXT_TRANSITIONS)) {
			for (const isLeaving of [false, true]) {
				for (const count of [1, 2, 9]) {
					for (let index = 0; index < count; index++) {
						const at = (progress: number) =>
							getUnitProgress({ progress, isLeaving, share, index, count });
						expect([type, at(1)]).toEqual([type, 1]);
						if (share > 0) expect([type, at(0)]).toEqual([type, 0]);
					}
				}
			}
			const end = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotate: 0, opacity: 1, blur: 0 };
			const last = resolve({ progress: 1, index: 3, text: "a" });
			const state = { ...end, ...last, isClipped: undefined };
			for (const key of Object.keys(end) as Array<keyof typeof end>) {
				expect(state[key]).toBeCloseTo(end[key], 6);
			}
		}
	});

	test("the same moment always looks the same", () => {
		for (const { resolve } of Object.values(TEXT_LOOPS)) {
			const at = () =>
				resolve({
					seconds: 1.37,
					index: 2,
					count: 5,
					clipProgress: 0.4,
					highlightColor: "#fff",
				});
			expect(at()).toEqual(at());
		}
	});

	test("a cut does not repeat the entrance or the exit", () => {
		const element = {
			type: "text",
			params: { "animation.in": "pop", "animation.out": "fade" },
		} as unknown as TextElement;
		expect(withoutTextMotion({ element, side: "out" }).params).toEqual({
			"animation.in": "pop",
			"animation.out": "none",
		});
		expect(withoutTextMotion({ element, side: "in" }).params).toEqual({
			"animation.in": "none",
			"animation.out": "fade",
		});
	});

	test("the properties offer exactly the movements that exist", () => {
		const transitions = ["none", ...Object.keys(TEXT_TRANSITIONS)].sort();
		expect(optionsOf("animation.in").sort()).toEqual(transitions);
		expect(optionsOf("animation.out").sort()).toEqual(transitions);
		expect(optionsOf("animation.loop").sort()).toEqual(
			["none", ...Object.keys(TEXT_LOOPS)].sort(),
		);
	});
});

describe("ready-made texts", () => {
	test("only use parameters that exist, with valid values", () => {
		const presets = TEXT_PRESET_GROUPS.flatMap((group) => group.items);
		expect(new Set(presets.map(({ id }) => id)).size).toBe(presets.length);
		for (const { id, params } of presets) {
			for (const [key, value] of Object.entries(params)) {
				const param = definitions.find((definition) => definition.key === key);
				expect([id, key, typeof value]).toEqual([id, key, typeof param?.default]);
				if (param?.type === "select") {
					expect(optionsOf(key)).toContain(String(value));
				}
			}
		}
	});

	test("a plain text has no style", () => {
		const params = Object.fromEntries(
			definitions.map((param) => [param.key, param.default]),
		);
		expect(readTextStyle({ params })).toBeNull();
		expect(readTextStyle({ params: {} })).toBeNull();
	});
});
