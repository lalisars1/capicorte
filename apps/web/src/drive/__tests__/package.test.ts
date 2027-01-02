import { describe, expect, test } from "bun:test";
import { parsePackage } from "../package";

const good = {
	format: 1,
	project: { metadata: { id: "p1", name: "Praia" }, version: 31, scenes: [] },
	media: [{ id: "a-1", name: "x.mp4", size: 3, type: "video" }],
};
const parse = (data: unknown) =>
	parsePackage({
		text: typeof data === "string" ? data : JSON.stringify(data),
		currentVersion: 31,
	});

describe("parsePackage", () => {
	test("reads what the app saves", () => {
		expect(parse(good).media[0].id).toBe("a-1");
	});

	test("refuses what it cannot open", () => {
		for (const data of [
			"{",
			"null",
			{},
			{ ...good, project: {} },
			{ ...good, project: { ...good.project, scenes: null } },
			{ ...good, media: [{ ...good.media[0], id: "../x" }] },
		]) {
			expect(() => parse(data)).toThrow("broken");
		}
		expect(() => parse({ ...good, format: 2 })).toThrow("newer");
		expect(() =>
			parse({ ...good, project: { ...good.project, version: 32 } }),
		).toThrow("newer");
	});
});
