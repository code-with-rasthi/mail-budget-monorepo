import type { BlockStyle } from "../../components/editor/mock-data";
import { columnTracks, columnWidths, equalColumnWidths, type ColumnLayout } from "./columns.ts";
import { deviceOverrides, type WebsiteDevice } from "./responsive-style.ts";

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

export function websiteColumnWidths(style: BlockStyle, layout: ColumnLayout | undefined, device: WebsiteDevice) {
  const counts = gridColumns(style);
  const count = columnCount(deviceOverrides(style, device).columns, counts[device]);
  return columnWidths(layout?.[device], equalColumnWidths(count));
}

export function websiteColumnTracks(layout?: ColumnLayout) {
  return Object.fromEntries(
    (["desktop", "tablet", "mobile"] as const).map((device) => [
      device === "desktop" ? "--column-tracks" : `--column-tracks-${device}`,
      layout?.[device] ? columnTracks(columnWidths(layout[device], [50, 50])) : "initial",
    ]),
  );
}
