import { describe, expect, test } from "bun:test";
import { parseEmojis } from "@/emoji-gg/api";
import { filterEmojis, getCredit } from "@/emoji-gg/search";

const raw = (id: number, title: string, more: object = {}) => ({
	id,
	title,
	slug: `${id}_${title}`,
	image: `https://cdn3.emoji.gg/emojis/${id}.png`,
	category: 12,
	license: "0",
	submitted_by: "ana",
	...more,
});
const titles = (data: unknown) =>
	parseEmojis({ data }).map(({ title }) => title);

describe("emoji.gg", () => {
	test("keeps only still pictures from the site", () => {
		const data = [
			raw(1, "cat"),
			raw(1, "cat"),
			raw(2, "party", { image: "https://cdn3.emoji.gg/emojis/2.gif" }),
			raw(3, "other", { image: "https://example.com/3.png" }),
			raw(4, "fake", { image: "https://cdn3.emoji.gg.example.com/4.png" }),
			null,
			{ id: "5" },
			raw(6, ":blob:"),
		];
		expect(titles(data)).toEqual(["cat", "blob"]);
		expect(() => parseEmojis({ data: { error: "no" } })).toThrow();
	});

	test("hides adult and hateful ones, not their neighbours", () => {
		const bad = ["anya_lewd", "FruitSex", "sweating_hitler", "sexemoji"];
		const good = ["asexual_heart", "BisexualHeart", "grape", "lollipop"];
		expect(titles([...bad, ...good].map((t, i) => raw(i + 1, t)))).toEqual(good);
		expect(titles([raw(1, "fine", { category: 9 })])).toEqual([]);
	});

	test("searches in Portuguese and by licence", () => {
		const emojis = parseEmojis({
			data: [
				raw(1, "RedHeart", { license: "1" }),
				raw(2, "heart_basic"),
				raw(3, "sad_cat", { license: "2", category: 3 }),
				raw(4, "heart_none", { license: "" }),
			],
		});
		const ids = (query: string, category: number | null, isFreeOnly: boolean) =>
			filterEmojis({ emojis, query, category, isFreeOnly }).map(({ id }) => id);
		expect(ids("coração", null, false)).toEqual([1, 2, 4]);
		expect(ids("Coração", null, true)).toEqual([1]);
		expect(ids("gato triste", null, false)).toEqual([3]);
		expect(ids("", 3, false)).toEqual([3]);
		expect(getCredit({ emoji: emojis[0] })).toContain("ana");
	});
});
