"use client";

import type { ReactNode } from "react";
import {
  SITE_FONTS,
  type SiteAppearance,
  type SiteFont,
  type SiteFontRole,
} from "@/puck/website/site-appearance";
import { MAX_SWATCHES, type ColorPalette, type ColorSwatch } from "@/puck/shared/palette";
import { EditorIcon } from "./editor-icon";
import { ColorPicker } from "./color-picker";
import { InspectorSection } from "./inspector-section";
import switchStyles from "./site-appearance-controls.module.css";

export function InspectorGroup({ title, children, initiallyOpen = true, summary }: {
  title: string;
  children: ReactNode;
  initiallyOpen?: boolean;
  summary?: ReactNode;
}) {
  return <InspectorSection title={title} summary={summary} initiallyOpen={initiallyOpen}>{children}</InspectorSection>;
}

export function PaletteColors({ appearance, onChange, scope = "site", disabled = false }: {
  appearance: ColorPalette;
  onChange: (colors: ColorSwatch[]) => void;
  scope?: "site" | "email";
  disabled?: boolean;
}) {
  const label = scope === "site" ? "Site colors" : "Email colors";
  const colors = appearance.colors;
  return (
    <InspectorGroup title={label}>
      <div className={switchStyles.swatches}>
        {colors.map(({ source, value }, index) => (
          <ColorPicker key={source} label={`Edit ${scope} color ${index + 1}`}
            palette={appearance} scope={scope} value={value} resetColor={source} editPalette disabled={disabled}
            triggerButton={{
              className: switchStyles.swatch, style: { backgroundColor: value },
              "aria-label": `Edit ${scope} color ${index + 1}, ${value}`, title: value,
            }}
            onChange={(next) => onChange(colors.map((entry) => entry.source === source ? { ...entry, value: next } : entry))} />
        ))}
        <ColorPicker label={`Add ${scope} color`} palette={appearance} scope={scope} value="#AB6845" editPalette
          disabled={disabled || colors.length >= MAX_SWATCHES}
          triggerButton={{ className: switchStyles.add, "aria-label": `Add ${scope} color`, children: <EditorIcon name="plus" size={13} /> }}
          validateColor={(next) => colors.some(({ source }) => source === next) ? "This color already has a swatch."
            : colors.length >= MAX_SWATCHES ? "The palette is full." : undefined}
          onChange={(next) => onChange([...colors, { source: next, value: next }])} />
      </div>
      <p className={switchStyles.hint}>Change a color here and it updates everywhere{scope === "email" ? " in this email" : ""}.</p>
    </InspectorGroup>
  );
}

type Props = {
  appearance: SiteAppearance;
  onChange: (appearance: SiteAppearance) => void;
};

export function SiteAppearanceControls({ appearance, onChange }: Props) {
  return (
    <>
      <PaletteColors appearance={appearance} onChange={(colors) => onChange({ ...appearance, colors })} />
      <InspectorGroup title="Site fonts">
        {([["headingFont", "Headings"], ["bodyFont", "Body text"]] as [SiteFontRole, string][]).map(([role, label]) => (
          <label key={role} className={switchStyles.row}>
            <span>{label}</span>
            <span className={switchStyles.select}>
              <select aria-label={`Site font for ${label.toLowerCase()}`} value={appearance[role] ?? ""}
                onChange={(event) => onChange({ ...appearance, [role]: (event.target.value || undefined) as SiteFont | undefined })}>
                <option value="">Template default</option>
                {SITE_FONTS.map((font) => <option key={font} value={font}>{font}</option>)}
              </select>
              <EditorIcon name="chevron" size={12} />
            </span>
          </label>
        ))}
      </InspectorGroup>
    </>
  );
}

