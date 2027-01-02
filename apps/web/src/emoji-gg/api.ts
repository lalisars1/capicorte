/** Emojis that people send to emoji.gg, see https://emoji.gg/developer */

const API_URL = "https://emoji.gg/api/";
const IMAGES_ORIGIN = "https://cdn3.emoji.gg";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const LIST_WAIT = 30_000;
const IMAGE_WAIT = 20_000;

export type EmojiLicense = "basic" | "cc-by" | "wtfpl" | "unknown";

export interface Emoji {
	id: number;
	title: string;
	slug: string;
	image: string;
	category: number;
	license: EmojiLicense;
	author: string;
}

const LICENSES: Record<string, EmojiLicense> = {
	"0": "basic",
	"1": "cc-by",
	"2": "wtfpl",
};

const ADULT_CATEGORY = 9;

/** Much of it is not in the site's own category for adults. */
const UNWANTED =
	/lewd|ahegao|hentai|porn|nsfw|penis|titty|tittie|boob|naked|nude|pussy|blowjob|dildo|loli(?!pop)|nigg|faggot|nazi|hitler|swastika|retard|whore|slut|(?<![a-z])rape|(?<!bi|pan|a|poly|demi|inter|homo|hetero|trans)sex/i;

function readText(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

/** What comes from the site is not trusted to have the right shape. */
export function parseEmojis({ data }: { data: unknown }): Emoji[] {
	if (!Array.isArray(data)) throw new Error("Unexpected answer from emoji.gg");
	const emojis = new Map<number, Emoji>();
	for (const entry of data) {
		if (typeof entry !== "object" || entry === null) continue;
		const raw = entry as Record<string, unknown>;
		const title = readText(raw.title).replace(/^:+|:+$/g, "").trim();
		const slug = readText(raw.slug);
		const image = readText(raw.image);
		if (typeof raw.id !== "number" || !title) continue;
		if (!image.startsWith(`${IMAGES_ORIGIN}/`) || !/\.png$/i.test(image)) {
			continue;
		}
		if (raw.category === ADULT_CATEGORY) continue;
		if (UNWANTED.test(title) || UNWANTED.test(slug)) continue;
		emojis.set(raw.id, {
			id: raw.id,
			title,
			slug,
			image,
			category: typeof raw.category === "number" ? raw.category : 0,
			license: LICENSES[String(raw.license)] ?? "unknown",
			author: readText(raw.submitted_by),
		});
	}
	return [...emojis.values()];
}

export async function fetchEmojis(): Promise<Emoji[]> {
	const response = await fetch(API_URL, {
		credentials: "omit",
		referrerPolicy: "no-referrer",
		signal: AbortSignal.timeout(LIST_WAIT),
	});
	if (!response.ok) throw new Error(`emoji.gg answered ${response.status}`);
	return parseEmojis({ data: await response.json() });
}

export async function fetchEmojiImage({
	emoji,
}: {
	emoji: Emoji;
}): Promise<Blob> {
	const response = await fetch(emoji.image, {
		credentials: "omit",
		referrerPolicy: "no-referrer",
		signal: AbortSignal.timeout(IMAGE_WAIT),
	});
	if (!response.ok) throw new Error(`emoji.gg answered ${response.status}`);
	const blob = await response.blob();
	if (!blob.type.startsWith("image/") || blob.size > MAX_IMAGE_BYTES) {
		throw new Error(`Not a usable image: ${blob.type}, ${blob.size} bytes`);
	}
	return blob;
}
