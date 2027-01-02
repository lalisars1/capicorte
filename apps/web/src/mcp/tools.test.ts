import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ParamDefinition } from "@/params";
import { readParamValues, ToolError, ToolInput } from "./input";
import tools from "./tools.json";

describe("the list given to the AIs", () => {
	test("has exactly the tools that exist", () => {
		// Read as text, because running it needs a browser
		const source = readFileSync(join(import.meta.dir, "tools.ts"), "utf8");
		const body = source.slice(source.indexOf("const tools: Record"));
		const existing = [...body.matchAll(/^\t([a-z_]+): (?:async )?\(/gm)];
		expect(tools.map(({ name }) => name).toSorted()).toEqual(
			existing.map(([, name]) => name).toSorted(),
		);
	});
});

describe("what an AI sends", () => {
	test("is refused when it has the wrong kind", () => {
		expect(() => new ToolInput([])).toThrow(ToolError);
		const input = new ToolInput({ time: "3", text: " ", list: [], flag: 1 });
		expect(() => input.number("time")).toThrow(ToolError);
		expect(() => input.number("missing")).toThrow(ToolError);
		expect(() => input.text("text")).toThrow(ToolError);
		expect(() => input.list("list")).toThrow(ToolError);
		expect(() => input.flag("flag")).toThrow(ToolError);
		expect(() => new ToolInput({ a: -1 }).number("a", { min: 0 })).toThrow(
			ToolError,
		);
	});

	test("only changes values that exist", () => {
		const params: ParamDefinition[] = [
			{ key: "opacity", label: "", type: "number", default: 1, min: 0, max: 1, step: 0.01 },
			{ key: "align", label: "", type: "select", default: "a", options: [{ value: "a", label: "" }] },
		];
		const read = (values: unknown) =>
			readParamValues({ input: new ToolInput(values), params });
		expect(read({ opacity: 0.5, align: "a" })).toEqual({ opacity: 0.5, align: "a" });
		expect(read({ opacity: 7 })).toEqual({ opacity: 1 });
		expect(() => read({ constructor: 1 })).toThrow(ToolError);
		expect(() => read({ align: "b" })).toThrow(ToolError);
		expect(() => read({ opacity: "1" })).toThrow(ToolError);
	});
});
