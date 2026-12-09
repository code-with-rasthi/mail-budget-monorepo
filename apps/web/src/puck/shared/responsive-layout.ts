import type { BlockStyle } from "../../components/editor/mock-data";

export type ResponsiveLayout = {
  contentAlign?: "left" | "center" | "right" | "stretch";
  contentAlignMobile?: "left" | "center" | "right" | "stretch";
  verticalAlignMobile?: "top" | "middle" | "bottom";
  directionMobile?: "Vertical" | "Horizontal" | "Grid";
  minHeightMobile?: number;
  widthModeMobile?: "Fill" | "Hug" | "Fixed";
  widthMobile?: number;
  maxWidthMobile?: number;
};
const align = (value: string | undefined, fallback: string) =>
  value === "left"
    ? "flex-start"
    : value === "right"
      ? "flex-end"
      : value === "center"
        ? "center"
        : value === "stretch"
          ? "stretch"
          : fallback;
const vertical = (value: string | undefined) =>
  value === "bottom" ? "flex-end" : value === "middle" ? "center" : "flex-start";
const bounded = (value: number | undefined, max = 4000) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(max, value))
    : undefined;

/** Opt-in variables preserve existing documents, including explicit zero phone overrides. */
export function responsiveLayoutVariables(
  style: Partial<BlockStyle>,
): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  const direction = style.direction || "Vertical";
  const phoneDirection =
    style.directionMobile || (direction === "Horizontal" ? "Vertical" : direction);
  result["--slot-align"] = align(
    style.contentAlign,
    direction === "Horizontal" ? "center" : "stretch",
  );
  result["--slot-phone-align"] = align(
    style.contentAlignMobile || style.contentAlign,
    phoneDirection === "Horizontal" ? "center" : "stretch",
  );
  if (style.directionMobile) {
    result["--phone-slot-display"] = phoneDirection === "Grid" ? "grid" : "flex";
    result["--phone-slot-direction"] = phoneDirection === "Horizontal" ? "row" : "column";
  }
  if (style.verticalAlignMobile) result["--phone-justify"] = vertical(style.verticalAlignMobile);
  const min = bounded(style.minHeightMobile);
  if (min !== undefined) result["--phone-min-height"] = `${min}px`;
  if (style.widthModeMobile) {
    result["--phone-width"] =
      style.widthModeMobile === "Fill"
        ? "100%"
        : style.widthModeMobile === "Hug"
          ? "fit-content"
          : `min(100%, ${bounded(style.widthMobile) ?? 320}px)`;
    // Explicit phone width takes precedence over a desktop fixed width/max-width.
    result["--phone-max-width"] = `${bounded(style.maxWidthMobile) || 100000}px`;
    result["--phone-flex"] = style.widthModeMobile === "Fill" ? "1 1 auto" : "0 0 auto";
  } else if (bounded(style.maxWidthMobile) !== undefined) {
    result["--phone-max-width"] = `${bounded(style.maxWidthMobile) || 100000}px`;
  }
  return result;
}
