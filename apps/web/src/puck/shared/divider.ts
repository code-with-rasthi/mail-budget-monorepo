import { isPaintHex } from "./palette.ts";

export const DIVIDER_LABEL_LIMIT = 80;
export const DIVIDER_PATTERNS = ["solid", "dashed", "dotted"] as const;
export type DividerStyle = {
  dividerStyle?: (typeof DIVIDER_PATTERNS)[number];
  /** Percentage of the available space after the block's padding. */
  dividerWidth?: number;
  dividerColor?: string;
  dividerThickness?: number;
};
export type DividerPaint = DividerStyle & { borderWidth?: number; borderColor?: string };

export function dividerLine(style: DividerStyle) {
  const pattern = DIVIDER_PATTERNS.find((option) => option === style.dividerStyle) ?? "solid";
  const width = typeof style.dividerWidth === "number" && Number.isFinite(style.dividerWidth)
    ? Math.min(100, Math.max(1, style.dividerWidth)) : 100;
  return { dividerStyle: pattern, dividerWidth: width };
}

export function dividerPaint(style: DividerPaint) {
  const { dividerStyle, dividerWidth } = dividerLine(style);
  const size = style.dividerThickness ?? style.borderWidth;
  const thickness = typeof size === "number" && Number.isFinite(size) ? Math.min(12, Math.max(1, size)) : 1;
  const color = style.dividerColor ?? style.borderColor;
  return { pattern: dividerStyle, width: dividerWidth, thickness, color: isPaintHex(color) ? color : "#dce5ef" };
}

export function dividerLabel(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, DIVIDER_LABEL_LIMIT) : "";
}
