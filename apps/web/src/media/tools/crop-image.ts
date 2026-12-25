import type { MediaAsset } from "@/media/types";
import { type CropRect, findAutoCrop } from "./auto-crop";

const ANALYSIS_SIZE = 160;
/** Above this area, a crop is not worth it. */
const MAX_CROP_AREA = 0.94;

export function findImageCrop({
	image,
	size,
	aspect,
}: {
	image: CanvasImageSource;
	size: { width: number; height: number };
	aspect: number | null;
}): CropRect | null {
	const scale = Math.min(1, ANALYSIS_SIZE / Math.max(size.width, size.height));
	const width = Math.max(1, Math.round(size.width * scale));
	const height = Math.max(1, Math.round(size.height * scale));
	const context = new OffscreenCanvas(width, height).getContext("2d");
	if (!context) return null;
	// Transparent areas count as background
	context.fillStyle = "#fff";
	context.fillRect(0, 0, width, height);
	context.drawImage(image, 0, 0, width, height);
	const pixels = context.getImageData(0, 0, width, height);
	return findAutoCrop({ pixels, aspect });
}

/** Trims what is around the subject or, in a busy photo, gets closer to it. */
export async function autoCropImage({
	asset,
}: {
	asset: MediaAsset;
}): Promise<File | null> {
	const image = await createImageBitmap(asset.file);
	const size = { width: image.width, height: image.height };
	const crop = [null, size.width / size.height]
		.map((aspect) => findImageCrop({ image, size, aspect }))
		.find((found) => found && found.width * found.height < MAX_CROP_AREA);
	image.close();
	return crop ? renderCrop({ asset, crop }) : null;
}

export async function renderCrop({
	asset,
	crop,
}: {
	asset: MediaAsset;
	crop: CropRect;
}): Promise<File> {
	const image = await createImageBitmap(asset.file);
	const width = Math.max(1, Math.round(crop.width * image.width));
	const height = Math.max(1, Math.round(crop.height * image.height));
	const canvas = new OffscreenCanvas(width, height);
	canvas
		.getContext("2d")
		?.drawImage(
			image,
			Math.round(crop.x * image.width),
			Math.round(crop.y * image.height),
			width,
			height,
			0,
			0,
			width,
			height,
		);
	image.close();
	const isJpeg = asset.file.type === "image/jpeg";
	const blob = await canvas.convertToBlob({
		type: isJpeg ? "image/jpeg" : "image/png",
		quality: 0.95,
	});
	const baseName = asset.name.replace(/\.[^.]+$/, "");
	return new File([blob], `${baseName} (cortada).${isJpeg ? "jpg" : "png"}`, {
		type: blob.type,
	});
}
