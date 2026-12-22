/** Size of the pictures on the cards, the same as the ones that came with the app. */
export const TARGET = { width: 640, height: 800 };

export interface Crop {
  /** 1 shows as much as possible. */
  zoom: number;
  /** Position from 0 (left, top) to 1 (right, bottom). */
  x: number;
  y: number;
}
export const WHOLE: Crop = { zoom: 1, x: 0.5, y: 0.5 };

/** The part of the picture that ends up on the card. */
export function cropArea(size: { width: number; height: number }, { zoom, x, y }: Crop) {
  const ratio = TARGET.width / TARGET.height;
  const width = Math.min(size.width, size.height * ratio) / zoom;
  const height = width / ratio;
  return { left: (size.width - width) * x, top: (size.height - height) * y, width, height };
}

/** Draws the card picture. Small originals are not blown up. */
export function drawCrop(canvas: HTMLCanvasElement, image: ImageBitmap, crop: Crop) {
  const area = cropArea(image, crop);
  const scale = Math.min(1, area.width / TARGET.width);
  canvas.width = Math.max(1, Math.round(TARGET.width * scale));
  canvas.height = Math.max(1, Math.round(TARGET.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, area.left, area.top, area.width, area.height, 0, 0, canvas.width, canvas.height);
}

export async function toWebp(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8));
  // Browsers that can't write WebP silently hand over a PNG.
  return blob?.type === 'image/webp' ? blob : null;
}
