import type { Data } from "@puckeditor/core";
import type { BlockStyle } from "../../components/editor/mock-data";
import { deviceOverrides, resolveResponsiveStyle } from "../shared/responsive-style.ts";
import { readSwatches, resolvePalettePaint, type ColorPalette } from "../shared/palette.ts";

export { paletteHex as siteHex, resolvePaletteColor as resolveSiteColor, resolvePalettePaint as resolveSitePaint } from "../shared/palette.ts";

export const SITE_FONTS = ["Inter", "Outfit", "Bricolage Grotesque", "DM Sans", "Playfair Display", "Lora", "Space Grotesk", "Geist", "Arial", "Georgia", "Times New Roman", "Anton"] as const;
export type SiteFont = (typeof SITE_FONTS)[number];
export type SiteFontRole = "headingFont" | "bodyFont";
export type SiteAppearance = ColorPalette & {
  headingFont?: SiteFont;
  bodyFont?: SiteFont;
};

const palettes: Record<string, string[]> = {
  cloudline: ["#2370D5", "#071C4D", "#DDF0FF", "#FFFFFF", "#6D788F"],
  logoipsum: ["#7B3030", "#102A3A", "#EBD7D3", "#FFFFFF", "#283640"],
  aera: ["#171717", "#515151", "#E4E4E4", "#FFFFFF", "#D5D5D5"],
  avenue: ["#35251E", "#624434", "#F8F3EE", "#FFFFFF", "#CCBBB0"],
  forma: ["#58645E", "#111211", "#E4EEE8", "#F5F5EA", "#7D8781"],
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const fontOption = (value: unknown): value is SiteFont =>
  SITE_FONTS.some((font) => font === value);

export function siteAppearance(header?: Data, templateId?: string): SiteAppearance {
  const raw = readSiteAppearance(header);
  if (raw) return raw;
  return { colors: (palettes[templateId ?? ""] ?? palettes.cloudline).map((source) => ({ source, value: source })) };
}

export function readSiteAppearance(header?: Data): SiteAppearance | undefined {
  const value = (header?.root.props as Record<string, unknown> | undefined)?.siteAppearance;
  if (!record(value) || !Array.isArray(value.colors)) return;
  return {
    colors: readSwatches(value.colors),
    ...(fontOption(value.headingFont) ? { headingFont: value.headingFont } : {}),
    ...(fontOption(value.bodyFont) ? { bodyFont: value.bodyFont } : {}),
  };
}

export function saveSiteAppearance(header: Data, appearance: SiteAppearance): Data {
  return {
    ...header,
    root: { ...header.root, props: { ...header.root.props, siteAppearance: appearance } } as Data["root"],
  };
}

/** Header undo history must not overwrite settings edited elsewhere in the site. */
export function preserveSiteSettings(header: Data, edit: Data): Data {
  const current = header.root.props as Record<string, unknown> | undefined;
  const incoming = edit.root.props as Record<string, unknown> | undefined;
  const keys = ["siteAppearance", "signInModal", "myAccount"];
  if (keys.every((key) => current?.[key] === incoming?.[key])) return edit;
  const props: Record<string, unknown> = { ...edit.root.props };
  for (const key of keys) {
    if (current?.[key] === undefined) delete props[key];
    else props[key] = current[key];
  }
  return { ...edit, root: { ...edit.root, props } };
}

export function siteFontRole(type: string): SiteFontRole {
  return ["Heading", "ArticleTitle", "BodyHeading"].includes(type) ? "headingFont" : "bodyFont";
}

export function usesSiteFont(style: { font?: string; useSiteFont?: boolean }) {
  return style.useSiteFont ?? (!style.font || style.font === "Geist" || style.font === "Inter");
}

export function siteFontStack(font: SiteFont): string {
  switch (font) {
    case "Inter": return "var(--font-site-inter, Arial), sans-serif";
    case "Geist": return "var(--font-geist-sans, Arial), sans-serif";
    case "Outfit": return "var(--font-email-outfit, Outfit), Arial, sans-serif";
    case "Bricolage Grotesque": return "var(--font-site-bricolage, Arial), sans-serif";
    case "DM Sans": return "var(--font-site-dm-sans, Arial), sans-serif";
    case "Playfair Display": return "var(--font-site-playfair, Georgia), serif";
    case "Lora": return "var(--font-site-lora, Georgia), serif";
    case "Space Grotesk": return "var(--font-site-space-grotesk, Arial), sans-serif";
    case "Anton": return "Anton, Impact, sans-serif";
    case "Georgia": return "Georgia, serif";
    case "Times New Roman": return "'Times New Roman', serif";
    default: return "Arial, sans-serif";
  }
}

export function resolveSiteBlockStyle<T extends Partial<BlockStyle>>(style: T, appearance: SiteAppearance, type: string): T {
  const paint = resolvePalettePaint(style, appearance);
  const font = appearance[siteFontRole(type)];
  if (!font) return paint;
  const themed = siteFontStack(font);
  const base = usesSiteFont(style) ? { ...paint, font: themed } : paint;
  let responsive = base.responsive;
  for (const device of ["tablet", "mobile"] as const) {
    const override = deviceOverrides(style, device);
    if (override.font === undefined && override.useSiteFont === undefined) continue;
    const effective = resolveResponsiveStyle(style, device);
    const followsSite = typeof override.font === "string"
      ? usesSiteFont({ font: override.font, useSiteFont: override.useSiteFont as boolean | undefined })
      : usesSiteFont(effective);
    const family = followsSite ? themed : effective.font;
    if (!family) continue;
    responsive = { ...responsive, [device]: { ...responsive?.[device], font: family } };
  }
  return responsive === base.responsive ? base : { ...base, responsive };
}
