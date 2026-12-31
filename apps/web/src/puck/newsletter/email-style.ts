import type { BlockStyle } from "@/components/editor/mock-data";
import { emailFont, isEmailFont } from "./email-appearance.ts";
import { BORDER_WIDTH_FIELDS, borderWidths } from "../shared/border.ts";
import { isPaintHex } from "../shared/palette.ts";
import {
  PADDING_SIDES,
  emailPadding,
  paddingLimit,
  paddingNumber,
  paddingPixels,
  safePaddingUnit,
} from "../shared/padding.ts";

const baseStyle: BlockStyle = {
  width: 552,
  height: 220,
  widthMode: "Fill",
  heightMode: "Hug",
  align: "left",
  verticalAlign: "top",
  direction: "Vertical",
  gap: 20,
  padding: 24,
  font: "Arial",
  weight: "Regular",
  color: "#29334A",
  fontSize: 16,
  fontUnit: "Px",
  letterSpacing: 0,
  lineHeight: 1.6,
  background: "#FFFFFF",
  borderColor: "#E6E8ED",
  borderWidth: 0,
  radius: 0,
  opacity: 100,
  shadow: "None",
  overlay: "#000000",
  overlayOpacity: 0,
  label: "Read the story",
  url: "https://example.com/story",
  fit: "Contain",
  alt: "",
  columns: 2,
};

export function emailStyle(patch: Partial<BlockStyle> = {}): BlockStyle {
  return { ...baseStyle, ...patch };
}
export function number(value: unknown, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}
export function color(value: unknown, fallback: string) {
  return isPaintHex(value) ? value : fallback;
}

// Shared normalization keeps the editable preview and exported styles in agreement.
export function normalizedEmailStyle(value: Partial<BlockStyle> = {}): BlockStyle {
  const s = emailStyle(value);
  const unit = safePaddingUnit(s.paddingUnit);
  const maxPadding = paddingLimit(unit, true);
  const padding = paddingNumber(s.padding, Math.min(24, maxPadding), maxPadding);
  const borderWidth = number(s.borderWidth, 0, 0, 12);
  return {
    ...s,
    paddingUnit: unit,
    ...Object.fromEntries(
      PADDING_SIDES.map((side) => [
        `padding${side}`,
        s[`padding${side}`] === undefined
          ? undefined
          : paddingNumber(s[`padding${side}`], padding, maxPadding),
      ]),
    ),
    font: isEmailFont(s.font) ? s.font : "Arial",
    fontUnit: "Px",
    fontSize: number(s.fontSize, 16, 8, 72),
    weight: ["Regular", "Medium", "Semibold", "Bold"].includes(s.weight) ? s.weight : "Regular",
    color: color(s.color, baseStyle.color),
    background: s.background === "transparent" ? "transparent" : color(s.background, "#FFFFFF"),
    borderColor: color(s.borderColor, baseStyle.borderColor),
    gradientTo: color(s.gradientTo, "") || undefined,
    gradientAngle: number(s.gradientAngle, 135, 0, 360),
    width: number(s.width, 552, 24, 600),
    widthMode: ["Fixed", "Fill", "Hug"].includes(s.widthMode) ? s.widthMode : "Fill",
    heightMode: "Hug",
    padding,
    gap: number(s.gap, 20, 0, 60),
    radius: number(s.radius, 0, 0, 40),
    borderWidth,
    ...Object.fromEntries(
      BORDER_WIDTH_FIELDS.map(([, key]) => [
        key,
        s[key] === undefined ? undefined : number(s[key], borderWidth, 0, 12),
      ]),
    ),
    letterSpacing: number(s.letterSpacing, 0, -2, 8),
    lineHeight: number(s.lineHeight, 1.6, 0.8, 3),
    align: ["left", "center", "right"].includes(s.align) ? s.align : "left",
    verticalAlign: ["top", "middle", "bottom"].includes(s.verticalAlign) ? s.verticalAlign : "top",
    opacity: 100,
    shadow: "None",
    overlayOpacity: 0,
    fit: "Contain",
    columns: 2,
  };
}

export function emailWeight(weight: string): number {
  const weights: Record<string, number> = {
    Regular: 400,
    Medium: 500,
    Semibold: 600,
    Bold: 700,
  };
  return weights[weight] ?? 400;
}
export function typography(s: BlockStyle, family = emailFont(s.font)) {
  return `font-family:${family};font-size:${s.fontSize}px;font-weight:${emailWeight(s.weight)};line-height:${s.lineHeight};letter-spacing:${s.letterSpacing}px;color:${s.color};text-align:${s.align};`;
}
export function surface(s: BlockStyle, gradient?: string) {
  const widths = borderWidths(s);
  const border = Object.values(widths).every((width) => width === widths.borderTopWidth)
    ? `border:${widths.borderTopWidth}px solid ${s.borderColor};`
    : BORDER_WIDTH_FIELDS.map(
        ([side, key]) => `border-${side.toLowerCase()}:${widths[key]}px solid ${s.borderColor};`,
      ).join("");
  return `background-color:${s.background};${gradient ? `background-image:${gradient};` : ""}${border}border-radius:${s.radius}px;`;
}

const BUTTON_MARGIN = { Top: 16, Right: 24, Bottom: 16, Left: 24 };
/** Space around an email layout's Button, in pixels. */
export function emailButtonMargin(s: Partial<BlockStyle>) {
  return Object.fromEntries(PADDING_SIDES.map((side) =>
    [side, paddingNumber(s[`margin${side}`], BUTTON_MARGIN[side], 80)])) as typeof BUTTON_MARGIN;
}

/** A button as a table, because Outlook ignores padding on a link. */
export function emailButton(s: BlockStyle, available: number, href: string, label: string, { family, roundBorder }: { family?: string; roundBorder?: boolean } = {}) {
  const width = s.widthMode === "Fill" ? ' width="100%"'
    : s.widthMode === "Fixed" ? ` width="${Math.round(Math.max(24, Math.min(available, s.width)))}"` : "";
  const buttonWidth = s.widthMode === "Fixed" ? Math.min(available, s.width) : available;
  const outlookPadding = PADDING_SIDES.map((side) => `${paddingPixels(s, side, buttonWidth)}px`).join(" ");
  return `<table role="presentation" border="0" cellspacing="0" cellpadding="0" align="${s.align}"${width}${roundBorder ? ' style="border-collapse:separate;border-spacing:0;"' : ""}><tr><td align="${s.align}" bgcolor="${s.background}" style="${surface(s)}mso-padding-alt:${outlookPadding};"><a${href && ` href="${href}"`} style="display:block;${emailPadding(s, buttonWidth)}${typography(s, family)}text-decoration:none;mso-padding-alt:0;border-radius:${s.radius}px;">${label}</a></td></tr></table>`;
}
