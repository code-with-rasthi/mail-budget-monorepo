import { isSafeUrl } from './safe-url.js';

/** The displayed src is the cropped asset; crop.src retains the editable original. */
export function checkImageCrop(
  props: Record<string, unknown>,
  report: (field: string, message: string) => void,
  validateSource = true,
) {
  if (props.crop === undefined) return;
  if (
    !props.crop ||
    typeof props.crop !== 'object' ||
    Array.isArray(props.crop)
  ) {
    report('crop', 'Crop must be an object');
    return;
  }
  const crop = props.crop as Record<string, unknown>;
  if (
    typeof crop.src !== 'string' ||
    !crop.src.trim() ||
    (validateSource &&
      (crop.src.length > 2048 || !isSafeUrl(crop.src, { image: true })))
  ) {
    report('crop.src', 'Use a valid original image URL');
  }
  const coordinates = [crop.x, crop.y, crop.width, crop.height];
  if (
    !coordinates.every(
      (value) => typeof value === 'number' && Number.isFinite(value),
    )
  ) {
    report('crop', 'Crop coordinates must be finite numbers');
    return;
  }
  const [x, y, width, height] = coordinates as number[];
  if (
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > 1.00000001 ||
    y + height > 1.00000001
  ) {
    report('crop', 'Crop must stay within the original image');
  }
}
