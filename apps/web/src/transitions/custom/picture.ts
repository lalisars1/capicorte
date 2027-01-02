import { isRecipePicture } from "./recipe";

/** Enough for a soft change, and small enough to travel inside a project. */
const MAX_SIDE = 384;
const MAX_LOADED = 24;

const loaded = new Map<string, Promise<OffscreenCanvas | null>>();
const ready = new Map<string, OffscreenCanvas>();

function toGray({ data }: ImageData) {
	for (let index = 0; index < data.length; index += 4) {
		const light =
			data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114;
		// What is transparent counts as white
		const alpha = data[index + 3] / 255;
		data.fill(Math.round(light * alpha + 255 * (1 - alpha)), index, index + 3);
		data[index + 3] = 255;
	}
}

/** Turns a picture of the user into one that says where the change starts. */
export async function buildRecipePicture({
	file,
}: {
	file: Blob;
}): Promise<string> {
	const bitmap = await createImageBitmap(file);
	const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("No canvas");
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
	toGray(pixels);
	ctx.putImageData(pixels, 0, 0);
	const picture = canvas.toDataURL("image/jpeg", 0.92);
	if (!isRecipePicture(picture)) throw new Error("The picture is too big");
	return picture;
}

async function decode(picture: string): Promise<OffscreenCanvas | null> {
	try {
		const image = new Image();
		image.src = picture;
		await image.decode();
		const width = Math.min(image.naturalWidth, MAX_SIDE);
		const height = Math.min(image.naturalHeight, MAX_SIDE);
		const canvas = new OffscreenCanvas(width, height);
		canvas.getContext("2d")?.drawImage(image, 0, 0, width, height);
		ready.set(picture, canvas);
		return canvas;
	} catch (error) {
		console.warn("Could not read the picture of a transition:", error);
		return null;
	}
}

/** Drawing cannot wait, so this has to end before it. */
export function loadRecipePicture({
	picture,
}: {
	picture: string;
}): Promise<OffscreenCanvas | null> {
	const existing = loaded.get(picture);
	if (existing) return existing;
	for (const key of loaded.keys()) {
		if (loaded.size < MAX_LOADED) break;
		loaded.delete(key);
		ready.delete(key);
	}
	const result = decode(picture);
	loaded.set(picture, result);
	return result;
}

export function getRecipePicture({
	picture,
}: {
	picture: string | undefined;
}): OffscreenCanvas | null {
	return (picture && ready.get(picture)) || null;
}
