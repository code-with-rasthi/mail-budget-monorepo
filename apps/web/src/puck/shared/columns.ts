export const COLUMN_SLOTS = ["left", "right", "third", "fourth"] as const;
export type ColumnSlot = (typeof COLUMN_SLOTS)[number];
export type ColumnDevice = "desktop" | "tablet" | "mobile";
export type ColumnLayout = Partial<Record<ColumnDevice, number[]>>;

const TOTAL = 10_000;
const MINIMUM = 100;

function distribute(weights: readonly number[], total = TOTAL): number[] {
  if (!weights.length) return [];
  const sum = weights.reduce((result, weight) => result + weight, 0);
  const shares = weights.map((weight) => sum ? total * weight / sum : total / weights.length);
  const narrow = shares.findIndex((share) => share < MINIMUM);
  if (narrow >= 0) {
    const remaining = distribute(weights.filter((_, index) => index !== narrow), total - MINIMUM);
    remaining.splice(narrow, 0, MINIMUM / 100);
    return remaining;
  }
  const rounded = shares.map(Math.floor);
  const remainder = total - rounded.reduce((result, width) => result + width, 0);
  const roundingOrder = shares.map((share, index) => ({ index, fraction: share - rounded[index] }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { index } of roundingOrder.slice(0, remainder)) rounded[index] += 1;
  return rounded.map((width) => width / 100);
}

export function equalColumnWidths(count: number) {
  return distribute(Array.from({ length: Math.max(1, Math.min(COLUMN_SLOTS.length, Math.round(count) || 1)) }, () => 1));
}

export function columnWidths(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value) || !value.length || value.length > COLUMN_SLOTS.length ||
    value.some((width) => typeof width !== "number" || !Number.isFinite(width) || width <= 0 || width > 100)) {
    return distribute(fallback);
  }
  return distribute(value);
}

export function resizeColumn(widths: number[], index: number, percent: number): number[] {
  if (widths.length === 1) return [100];
  if (!Number.isFinite(percent) || index < 0 || index >= widths.length) return widths;
  const selected = Math.max(MINIMUM, Math.min(TOTAL - (widths.length - 1) * MINIMUM, Math.round(percent * 100)));
  const next = distribute(widths.filter((_, i) => i !== index), TOTAL - selected);
  next.splice(index, 0, selected / 100);
  return next;
}

export function addColumnWidth(widths: number[]) {
  if (widths.length >= COLUMN_SLOTS.length) return widths;
  const newWidth = Math.round(TOTAL / (widths.length + 1));
  return [...distribute(widths, TOTAL - newWidth), newWidth / 100];
}

export function removeColumnWidth(widths: number[], index: number) {
  return widths.length === 1 ? widths : distribute(widths.filter((_, i) => i !== index));
}

export function columnTracks(widths: number[]) {
  return widths.map((width) => `minmax(0,${width}fr)`).join(" ");
}

export function columnTrackStyles(
  desktop: number[], tablet: number[], mobile: number[],
) {
  return {
    "--column-tracks": columnTracks(desktop),
    "--column-tracks-tablet": columnTracks(tablet),
    "--column-tracks-mobile": columnTracks(mobile),
  };
}

export function columnDeviceWidths(layout: ColumnLayout | undefined, desktop: number[], legacyMobile = desktop) {
  return {
    desktop,
    tablet: columnWidths(layout?.tablet, desktop.length > 2 ? equalColumnWidths(2) : desktop),
    mobile: columnWidths(layout?.mobile, legacyMobile),
  };
}
