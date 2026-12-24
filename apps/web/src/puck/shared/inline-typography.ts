import { BODY_FONTS } from "../../content/model.ts";
import { EMAIL_FONTS, emailFont } from "../newsletter/email-appearance.ts";
import { SITE_FONTS, siteFontStack, type SiteFont } from "../website/site-appearance.ts";
import { literalColorHex, paletteHex, resolvePaletteColor, type ColorPalette } from "./palette.ts";

export const INLINE_TYPOGRAPHY = ["font", "size", "color", "weight", "slant"] as const;
export type InlineTypography = typeof INLINE_TYPOGRAPHY[number];
const fonts = new Set<string>([...BODY_FONTS, ...EMAIL_FONTS, ...SITE_FONTS]);

export function inlineTypographyValue(kind: InlineTypography, value: unknown): string | undefined {
  if (typeof value !== "string") return;
  if (kind === "font") return fonts.has(value) ? value : undefined;
  if (kind === "color") return literalColorHex(value) ? value.toUpperCase() : paletteHex(value);
  if (kind === "weight") return value === "400" || value === "700" ? value : undefined;
  if (kind === "slant") return value === "normal" || value === "italic" ? value : undefined;
  if (!/^\d+(?:\.\d{1,2})?px$/.test(value)) return;
  const size = parseFloat(value);
  return size >= 1 && size <= 160 ? `${size}px` : undefined;
}

export function inlineColorVariable(source: string) {
  return `--budgetly-inline-color-${source.slice(1).toUpperCase()}`;
}

export function inlineTypographyStyle(kind: InlineTypography, value: string, options: {
  palette?: ColorPalette; email?: boolean; canvas?: boolean;
} = {}) {
  const valid = inlineTypographyValue(kind, value);
  if (!valid) return "";
  if (kind === "weight") return `font-weight:${valid};`;
  if (kind === "slant") return `font-style:${valid};`;
  if (kind === "size") return `font-size:${valid};`;
  if (kind === "font") {
    const family = !options.email && SITE_FONTS.includes(valid as SiteFont)
      ? siteFontStack(valid as SiteFont) : emailFont(valid, !!options.canvas);
    return `font-family:${family};`;
  }
  const resolved = resolvePaletteColor(valid, options.palette);
  return options.canvas && !literalColorHex(valid)
    ? `color:var(${inlineColorVariable(valid)}, ${resolved});`
    : `color:${resolved};`;
}

export function inlineTypographyAttribute(attributes: string) {
  const match = attributes.match(/(?:^|\s)data-budgetly-(font|size|color|weight|slant)\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (!match) return;
  const kind = match[1].toLowerCase() as InlineTypography;
  const value = inlineTypographyValue(kind, match[2] ?? match[3]);
  return value ? { kind, value } : undefined;
}
