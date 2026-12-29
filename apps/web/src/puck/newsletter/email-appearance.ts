import type { NewsletterData } from "./model";
import type { BodyData } from "../../content/model";
import { paletteHex, readSwatches, resolvePalettePaint, type ColorPalette } from "../shared/palette.ts";

export const EMAIL_FONTS = ["Arial", "Verdana", "Georgia", "Times New Roman", "Courier New", "Outfit"] as const;
export type EmailFont = (typeof EMAIL_FONTS)[number];
export type EmailAppearance = ColorPalette & { headingFont?: EmailFont; bodyFont?: EmailFont };

export const isEmailFont = (value: unknown): value is EmailFont => EMAIL_FONTS.some((font) => font === value);

export function readEmailAppearance(value: unknown): EmailAppearance | undefined {
  if (!value || typeof value !== "object" || !("colors" in value) || !Array.isArray(value.colors)) return;
  const headingFont = "headingFont" in value && isEmailFont(value.headingFont) ? value.headingFont : undefined;
  const bodyFont = "bodyFont" in value && isEmailFont(value.bodyFont) ? value.bodyFont : undefined;
  return { colors: readSwatches(value.colors), headingFont, bodyFont };
}

export function defaultEmailPalette(layout: NewsletterData, body: BodyData): EmailAppearance {
  const counts = new Map<string, number>();
  function add(value: unknown) {
    const color = paletteHex(value);
    if (color) counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  function collect(value: unknown) {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      const props = item?.props;
      if (!props) continue;
      for (const key of ["color", "background", "gradientTo", "buttonFill", "buttonTextColor"]) add(props.style?.[key]);
      for (const key of ["color", "background", "borderColor"]) add(props.style?.button?.[key]);
      for (const key of ["content", "left", "right", "third", "fourth", "social"]) collect(props[key]);
    }
  }
  add(layout.root.props?.canvasColor);
  collect(layout.content);
  collect(body.content);
  const used = [...counts].sort(([, left], [, right]) => right - left).map(([color]) => color);
  const colors = [...new Set([...used, "#29334A", "#2370D5", "#FFFFFF", "#E6E8ED", "#FF704B"])].slice(0, 5);
  return { colors: colors.map((source) => ({ source, value: source })) };
}

export function emailFontRole(type: string): "headingFont" | "bodyFont" {
  return ["EmailHeading", "EmailPostTitle", "EmailHeader", "BodyHeading", "title", "headerText"].includes(type) ? "headingFont" : "bodyFont";
}

export function followsEmailFont(style: { font?: string; useEmailFont?: boolean }) {
  return style.useEmailFont ?? (!style.font || style.font === "Arial");
}

export function resolveEmailStyle<T extends { font?: string; useEmailFont?: boolean }>(style: T, appearance: EmailAppearance | undefined, type: string, preserveLiteral = false): T {
  const paint = resolvePalettePaint(style, appearance, preserveLiteral);
  const font = appearance?.[emailFontRole(type)];
  return font && followsEmailFont(style) ? { ...paint, font } : paint;
}

export function emailBodyFont(font: string | undefined, appearance: EmailAppearance | undefined, type: string, canvas = false) {
  const inherited = !font && appearance?.[emailFontRole(type)];
  return inherited ? emailFont(inherited, canvas) : undefined;
}

export function emailFont(font: string, canvas = false) {
  if (font === "Outfit") return canvas ? "var(--font-email-outfit, Outfit), Arial, sans-serif" : "Outfit, Arial, sans-serif";
  if (font === "Georgia" || font === "Times New Roman") return `${font}, serif`;
  if (font === "Courier New") return "Courier New, monospace";
  return `${font}, sans-serif`;
}
