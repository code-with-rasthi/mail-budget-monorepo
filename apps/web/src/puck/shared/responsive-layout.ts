import type { BlockStyle } from "../../components/editor/mock-data";

export const ITEM_ALIGNMENTS = ["start", "center", "end", "stretch"] as const;
export const CONTENT_JUSTIFICATIONS = [
  "start",
  "center",
  "end",
  "space-between",
  "space-around",
  "space-evenly",
] as const;

export type ResponsiveLayout = {
  alignItems?: (typeof ITEM_ALIGNMENTS)[number];
  justifyItems?: (typeof ITEM_ALIGNMENTS)[number];
  justifyContent?: (typeof CONTENT_JUSTIFICATIONS)[number];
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

export function layoutAlignment(style: Partial<BlockStyle>) {
  const grid = style.direction === "Grid";
  const horizontal = style.direction === "Horizontal";
  const alignItems = ITEM_ALIGNMENTS.find((item) => item === style.alignItems);
  const justifyItems = grid ? ITEM_ALIGNMENTS.find((item) => item === style.justifyItems) : undefined;
  const justifyContent = grid
    ? undefined
    : CONTENT_JUSTIFICATIONS.find((item) => item === style.justifyContent);

  return {
    alignItems: alignItems ?? align(style.contentAlign, horizontal ? "center" : "stretch"),
    justifyItems: justifyItems ?? "normal",
    justifyContent: justifyContent ?? "normal",
    grow: alignItems || justifyItems || justifyContent ? 1 : 0,
    alignsHorizontally: Boolean(grid ? justifyItems : horizontal ? justifyContent : alignItems),
  };
}

/** Opt-in variables preserve existing documents, including explicit zero phone overrides. */
export function responsiveLayoutVariables(
  style: Partial<BlockStyle>,
): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  const direction = style.direction || "Vertical";
  const phoneDirection =
    style.directionMobile || (direction === "Horizontal" ? "Vertical" : direction);
  const alignment = layoutAlignment(style);
  const phone = layoutAlignment({
    ...style,
    direction: phoneDirection,
    contentAlign: style.contentAlignMobile || style.contentAlign,
  });
  result["--slot-align"] = alignment.alignItems;
  result["--slot-justify-items"] = alignment.justifyItems;
  result["--slot-justify-content"] = alignment.justifyContent;
  result["--slot-grow"] = alignment.grow;
  result["--slot-phone-align"] = phone.alignItems;
  result["--slot-phone-justify-items"] = phone.justifyItems;
  result["--slot-phone-justify-content"] = phone.justifyContent;
  result["--slot-phone-grow"] = phone.grow;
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
