export type ColorSwatch = { source: string; value: string };
export type ColorPalette = { colors: ColorSwatch[] };
export const MAX_SWATCHES = 24;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function paletteHex(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(value)) return value.toUpperCase().replace(/[0-9A-F]/g, (digit) => digit + digit);
}

/** An opaque eight-digit CSS hex is an independent paint, even when it matches a swatch. */
export function literalColorHex(value: unknown): string | undefined {
  return typeof value === "string" && /^#[0-9a-f]{6}ff$/i.test(value)
    ? value.slice(0, 7).toUpperCase() : undefined;
}

export function isPaintHex(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}(?:ff)?$/i.test(value);
}

export function customPaletteColor(hex: string) {
  return `${hex.toUpperCase()}FF`;
}

export function readSwatches(value: unknown): ColorSwatch[] {
  const colors = new Map<string, ColorSwatch>();
  if (Array.isArray(value)) for (const item of value.slice(0, MAX_SWATCHES)) {
    if (!record(item)) continue;
    const source = paletteHex(item.source);
    const color = paletteHex(item.value);
    if (source && color && !colors.has(source)) colors.set(source, { source, value: color });
  }
  return [...colors.values()];
}

export function resolvePaletteColor<T>(value: T, palette?: ColorPalette, preserveLiteral = false): T | string {
  const literal = literalColorHex(value);
  if (literal) return preserveLiteral ? value : literal;
  const source = paletteHex(value);
  if (!source || !palette) return value;
  const swatch = palette.colors.find((entry) => entry.source === source);
  return swatch && swatch.source !== swatch.value ? swatch.value : value;
}

const isColorField = (key: string) =>
  /color|fill|background|tint/i.test(key) ||
  /^(ink|buttonHover|overlay(?:Mobile)?|gradientTo(?:Mobile)?|textGradient(?:Start|End)(?:Mobile)?|current|completed|upcoming)$/.test(key);

/** Apply swatches once to paint fields. Keep the authored values in the document. */
export function resolvePalettePaint<T>(value: T, palette?: ColorPalette, preserveLiteral = false): T {
  if (!record(value)) return value;
  let copy: Record<string, unknown> | undefined;
  for (const [key, field] of Object.entries(value)) {
    const next = record(field)
      ? resolvePalettePaint(field, palette, preserveLiteral)
      : isColorField(key) ? resolvePaletteColor(field, palette, preserveLiteral) : field;
    if (next !== field) (copy ??= { ...value })[key] = next;
  }
  return (copy ?? value) as T;
}
