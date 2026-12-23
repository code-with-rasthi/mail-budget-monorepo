export type CropRect = { x: number; y: number; width: number; height: number };
export type ImageCrop = CropRect & { src: string };
export type CropHandle = "move" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

export const FULL_CROP: CropRect = { x: 0, y: 0, width: 1, height: 1 };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function readImageCrop(value: unknown): ImageCrop | undefined {
  if (!value || typeof value !== "object") return undefined;
  const crop = value as Partial<ImageCrop>;
  if (
    typeof crop.src !== "string" ||
    !crop.src ||
    ![crop.x, crop.y, crop.width, crop.height].every(
      (number) => typeof number === "number" && Number.isFinite(number),
    )
  )
    return undefined;
  const { src, x, y, width, height } = crop as ImageCrop;
  if (
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > 1.00000001 ||
    y + height > 1.00000001
  )
    return undefined;
  return { src, x, y, width, height };
}

/** Move or resize a crop in normalized image coordinates, keeping the opposite edge fixed. */
export function adjustCrop(
  rect: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  minWidth = 0.01,
  minHeight = 0.01,
): CropRect {
  if (handle === "move")
    return {
      ...rect,
      x: clamp(rect.x + dx, 0, 1 - rect.width),
      y: clamp(rect.y + dy, 0, 1 - rect.height),
    };
  let left = rect.x,
    top = rect.y,
    right = rect.x + rect.width,
    bottom = rect.y + rect.height;
  if (handle.includes("w")) left = clamp(left + dx, 0, right - Math.min(minWidth, rect.width));
  if (handle.includes("e")) right = clamp(right + dx, left + Math.min(minWidth, rect.width), 1);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - Math.min(minHeight, rect.height));
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + Math.min(minHeight, rect.height), 1);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function cropPixels(rect: CropRect, width: number, height: number) {
  const left = clamp(Math.round(rect.x * width), 0, width - 1);
  const top = clamp(Math.round(rect.y * height), 0, height - 1);
  const right = clamp(Math.round((rect.x + rect.width) * width), left + 1, width);
  const bottom = clamp(Math.round((rect.y + rect.height) * height), top + 1, height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function isFullCrop(rect: CropRect) {
  return rect.x === 0 && rect.y === 0 && rect.width === 1 && rect.height === 1;
}

/** A different image starts with its own original; old crop coordinates must not follow it. */
export function replaceImageSource(src: string) {
  return { src, crop: undefined };
}

export function localRasterImage(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1_400_000 &&
    /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value)
  );
}
