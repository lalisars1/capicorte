import { describe, expect, test } from "bun:test";
import { BlobCollector } from "@/youtube/join-tracks";

const write = (collector: BlobCollector, position: number, text: string) =>
	collector.write({ data: new TextEncoder().encode(text), position });
const read = (collector: BlobCollector) =>
	collector.toBlob({ type: "video/mp4" }).text();

describe("file collected in pieces", () => {
	test("appends and goes back to change bytes", async () => {
		const collector = new BlobCollector();
		write(collector, 0, "abcd");
		write(collector, 4, "efgh");
		write(collector, 8, "ij");
		write(collector, 1, "X");
		write(collector, 3, "YYY");
		write(collector, 10, "k");
		expect(await read(collector)).toBe("aXcYYYghijk");
	});

	test("a change can run past the end", async () => {
		const collector = new BlobCollector();
		write(collector, 0, "abc");
		write(collector, 2, "ZZZ");
		write(collector, 5, "d");
		expect(await read(collector)).toBe("abZZZd");
	});

	test("refuses a gap", () => {
		expect(() => write(new BlobCollector(), 3, "a")).toThrow();
	});
});
