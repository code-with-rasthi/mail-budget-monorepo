"use client";

import { COLUMN_SLOTS, addColumnWidth, equalColumnWidths, removeColumnWidth, resizeColumn } from "@/puck/shared/columns";
import { Numeric } from "./style-inspector";
import s from "./editor-shell.module.css";

export function ColumnWidthsControl({ widths, onChange, onRemove, help, maxColumns = COLUMN_SLOTS.length }: {
  widths: number[];
  maxColumns?: number;
  onChange: (widths: number[]) => void;
  onRemove?: (index: number, widths: number[]) => void;
  help?: string;
}) {
  return (
    <div className={s.columnWidthsControl}>
      {widths.map((width, index) => (
        <div className={s.columnWidthRow} key={index}>
          <Numeric label={`Column ${index + 1} width`} value={width} min={1} max={100} step={0.01}
            unit="%" onChange={(next) => onChange(resizeColumn(widths, index, next))} />
          {widths.length > 1 && (
            <button type="button" aria-label={`Remove column ${index + 1}`}
              onClick={() => {
                const next = removeColumnWidth(widths, index);
                if (onRemove) onRemove(index, next);
                else onChange(next);
              }}>×</button>
          )}
        </div>
      ))}
      <div className={s.columnWidthActions}>
        <button type="button" disabled={widths.length >= maxColumns}
          onClick={() => onChange(addColumnWidth(widths))}>Add column</button>
        <button type="button" disabled={widths.length < 2}
          onClick={() => onChange(equalColumnWidths(widths.length))}>Equal widths</button>
        <span>100% total</span>
      </div>
      {help && <p className={s.fieldHint}>{help}</p>}
    </div>
  );
}
