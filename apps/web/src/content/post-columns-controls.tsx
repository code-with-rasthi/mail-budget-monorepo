"use client";

import { useState } from "react";
import { ColumnWidthsControl } from "../components/editor/column-widths-control";
import { Disclosure, SelectField } from "../components/editor/style-inspector";
import { COLUMN_SLOTS, columnDeviceWidths, removeColumnWidth, type ColumnDevice, type ColumnLayout } from "../puck/shared/columns";
import { newsletterColumnWidths } from "./columns";

export function PostColumnsControls({ value, emailOnly = false, onChange }: {
  value: Record<string, unknown>;
  emailOnly?: boolean;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const [device, setDevice] = useState<ColumnDevice>("desktop");
  const layout = value.columnLayout as ColumnLayout | undefined;
  const desktop = newsletterColumnWidths(value);
  const widths = columnDeviceWidths(layout, desktop, [100]);
  const active = emailOnly ? "desktop" : device;

  function update(next: number[], remove?: number) {
    const nextLayout: ColumnLayout = { ...layout, [active]: next };
    const patch: Record<string, unknown> = { columnLayout: nextLayout };
    if (active === "desktop" && next.length !== desktop.length) {
      const slots = COLUMN_SLOTS.map((slot) => Array.isArray(value[slot]) ? value[slot] as unknown[] : []);
      if (remove !== undefined) {
        // Keep the saved content in reading order, even when a populated column is removed.
        const [removed] = slots.splice(remove, 1);
        const neighbor = Math.max(0, remove - 1);
        slots[neighbor] = remove === 0 ? [...removed, ...slots[neighbor]] : [...slots[neighbor], ...removed];
        for (const breakpoint of ["tablet", "mobile"] as const) {
          const responsiveWidths = nextLayout[breakpoint];
          if (responsiveWidths && responsiveWidths.length > next.length) {
            nextLayout[breakpoint] = removeColumnWidth(responsiveWidths, remove);
          }
        }
      }
      COLUMN_SLOTS.forEach((slot, index) => { patch[slot] = slots[index] ?? []; });
    }
    onChange(patch);
  }

  return (
    <Disclosure title="Column layout" initialOpen>
      {!emailOnly && (
        <SelectField label="Column device" options={["Desktop", "Tablet", "Mobile"]}
          value={active[0].toUpperCase() + active.slice(1)}
          onChange={(next) => setDevice(next.toLowerCase() as ColumnDevice)} />
      )}
      <ColumnWidthsControl
        widths={widths[active]}
        maxColumns={active === "desktop" ? COLUMN_SLOTS.length : desktop.length}
        onChange={update}
        onRemove={(index, next) => update(next, index)}
        help={active === "desktop" ? "Removing a column moves its content into the adjacent column." :
          "These tracks reflow the same content on this device."}
      />
      <SelectField
        label={emailOnly ? "Mobile columns" : "Email on mobile"}
        value={value.stackOnMobile === false ? "Side by side" : "Stack"}
        options={["Stack", "Side by side"]}
        onChange={(option) => onChange({ stackOnMobile: option === "Stack" })}
      />
    </Disclosure>
  );
}
