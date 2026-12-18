import { COLUMN_SLOTS, columnWidths, type ColumnLayout } from "../puck/shared/columns.ts";

// Earlier body drafts used equal slots, and earlier email layouts saved only the left width.
export function newsletterColumnWidths(props: Record<string, unknown>) {
  const layout = props.columnLayout as ColumnLayout | undefined;
  const left = typeof props.leftWidth === "number" && Number.isFinite(props.leftWidth)
    ? Math.max(15, Math.min(85, props.leftWidth)) : 50;
  return columnWidths(layout?.desktop, [left, 100 - left]);
}

export function newsletterColumnSlots(props: Record<string, unknown>) {
  return COLUMN_SLOTS.slice(0, newsletterColumnWidths(props).length);
}

export function emailColumnsTable(
  widths: number[],
  gap: number,
  stack: boolean,
  verticalAlign: string,
  render: (index: number, space: number) => string,
  available: number,
) {
  const cells = widths.map((width, index) => {
    const left = index ? gap / 2 : 0;
    const right = index < widths.length - 1 ? gap / 2 : 0;
    const classes = stack ? ` class="email-column${index ? " email-column-right" : ""}"` : "";
    const space = Math.max(24, available * width / 100 - left - right);
    return `<td${classes} width="${width}%" valign="${verticalAlign}" style="width:${width}%;box-sizing:border-box;vertical-align:${verticalAlign};padding:0 ${right}px 0 ${left}px;">${render(index, space)}</td>`;
  });
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;"><tr>${cells.join("")}</tr></table>`;
}

