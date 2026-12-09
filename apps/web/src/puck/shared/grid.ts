import type { BlockStyle } from "../../components/editor/mock-data";

const columnCount = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(1, Math.min(4, Math.round(value)))
    : fallback;
export function gridColumns(style: Partial<BlockStyle>) {
  const desktop = columnCount(style.columns, 2);
  return {
    desktop,
    tablet: columnCount(style.columnsTablet, Math.min(desktop, 2)),
    mobile: columnCount(style.columnsMobile, 1),
  };
}
export function gridColumnStyles(style: Partial<BlockStyle>) {
  const counts = gridColumns(style);
  return {
    "--grid-columns": counts.desktop,
    "--grid-columns-tablet": counts.tablet,
    "--grid-columns-mobile": counts.mobile,
  };
}
