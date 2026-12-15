export const BORDER_WIDTH_FIELDS = [
  ["Top", "borderTopWidth"],
  ["Right", "borderRightWidth"],
  ["Bottom", "borderBottomWidth"],
  ["Left", "borderLeftWidth"],
] as const;

type BorderWidthKey = (typeof BORDER_WIDTH_FIELDS)[number][1];
type BorderWidths = Partial<Record<BorderWidthKey | "borderWidth", number>>;

function validWidth(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function borderWidths(style: BorderWidths) {
  const fallback = validWidth(style.borderWidth) ?? 0;
  return {
    borderTopWidth: validWidth(style.borderTopWidth) ?? fallback,
    borderRightWidth: validWidth(style.borderRightWidth) ?? fallback,
    borderBottomWidth: validWidth(style.borderBottomWidth) ?? fallback,
    borderLeftWidth: validWidth(style.borderLeftWidth) ?? fallback,
  };
}

export function borderWidthCss(style: BorderWidths) {
  const widths = Object.values(borderWidths(style));
  return widths.every((width) => width === widths[0])
    ? widths[0] + "px"
    : widths.map((width) => width + "px").join(" ");
}
