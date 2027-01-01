import { useResponsiveInspector } from "./responsive-inspector";
import { ResponsiveSpacingControl } from "./responsive-spacing-control";
import { useState } from "react";
import {
  PADDING_SIDES,
  changePadding,
  changePaddingUnit,
  paddingLimit,
  paddingUnit,
  paddingValues,
  type PaddingUnit,
} from "@/puck/shared/padding";
import {
  changeMargin,
  changeMarginUnit,
  marginStyles,
  marginUnit,
  marginValues,
} from "@/puck/shared/margin";
import type { BlockStyle } from "./mock-data";
import { EditorIcon } from "./editor-icon";
import styles from "./editor-shell.module.css";

function SpacingValue({
  value,
  label,
  placeholder,
  title,
  min,
  max,
  onChange,
  onClear,
}: {
  value: number | string;
  label: string;
  placeholder?: string;
  title: string;
  min: number;
  max: number;
  onChange: (value: number) => void;
  onClear: () => void;
}) {
  // Keep incomplete input such as "-" or "1." while the user types.
  const [draft, setDraft] = useState<{ text: string; modelValue: number | string } | null>(null);
  const editing = draft?.modelValue === value;
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={editing ? draft.text : value}
      placeholder={placeholder}
      title={title}
      onFocus={() => setDraft({ text: String(value), modelValue: value })}
      onChange={(event) => {
        const next = event.target.value;
        const valid = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(next) && Number.isFinite(Number(next));
        const modelValue = valid ? clamp(Number(next)) : value;
        setDraft({ text: next, modelValue });
        if (valid) onChange(Number(modelValue));
      }}
      onBlur={() => {
        if (editing && draft.text === "") onClear();
        else if (
          editing &&
          /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(draft.text) &&
          Number.isFinite(Number(draft.text)) &&
          clamp(Number(draft.text)) !== value
        )
          onChange(clamp(Number(draft.text)));
        setDraft(null);
      }}
    />
  );
}

type SpacingProps = {
  kind: "padding" | "margin";
  /** Another name for the setting, such as Margin for the padding around a button. */
  label?: string;
  value: Partial<BlockStyle>;
  onChange: (patch: Partial<BlockStyle>) => void;
  email?: boolean;
  /** For a box that is one size on every device and always in pixels, such as a pop-up. */
  pixelsOnly?: boolean;
};

export function SpacingControl(props: SpacingProps) {
  const { enabled } = useResponsiveInspector();
  return enabled && !props.email && !props.pixelsOnly ? (
    <ResponsiveSpacingControl {...props} />
  ) : (
    <LegacySpacingControl {...props} />
  );
}

function LegacySpacingControl({
  kind,
  label = kind === "padding" ? "Padding" : "Margin",
  value,
  onChange,
  email = false,
  pixelsOnly = false,
}: SpacingProps) {
  const api =
    kind === "padding"
      ? {
          values: paddingValues,
          unit: paddingUnit,
          change: changePadding,
        }
      : {
          values: marginValues,
          unit: marginUnit,
          change: changeMargin,
        };
  const values = api.values(value);
  const unit = api.unit(value);
  const renderedMargins = marginStyles(value);
  const linked =
    value[`${kind}Linked`] ??
    PADDING_SIDES.every(
      (side) =>
        values[side] === values.Top &&
        (kind === "padding" || renderedMargins[`margin${side}`] !== "auto"),
    );
  const max = paddingLimit(unit, email || pixelsOnly);
  const min = kind === "margin" ? -max : 0;
  return (
    <fieldset className={styles.paddingControl}>
      <legend className={styles.srOnly}>{label}</legend>
      <div className={styles.paddingHeader}>
        <span>{label}</span>
        {pixelsOnly ? <span className={styles.paddingUnit}>px</span> : <label className={styles.paddingUnit}>
          <span className={styles.srOnly}>{label} unit</span>
          <select
            aria-label={`${label} unit`}
            value={unit}
            title="Choose px, %, or rem. Numbers are kept within the supported range."
            onChange={(event) =>
              onChange(
                kind === "padding"
                  ? changePaddingUnit(value, event.target.value as PaddingUnit, "desktop", email)
                  : changeMarginUnit(value, event.target.value as PaddingUnit, "desktop"),
              )
            }
          >
            <option value="px">px</option>
            <option value="%">%</option>
            <option value="rem">rem</option>
          </select>
        </label>}
      </div>
      <div className={styles.spacingDiagram}>
        {PADDING_SIDES.map((side) => {
          const automatic = kind === "margin" && renderedMargins[`margin${side}`] === "auto";
          return (
            <label key={side}>
              <SpacingValue
                key={unit}
                label={`${label} ${side.toLowerCase()}`}
                min={min}
                max={max}
                value={automatic ? "" : values[side]}
                placeholder={automatic ? "auto" : undefined}
                title={
                  automatic
                    ? "Automatic margin for alignment. Clear this side to restore it."
                    : `${side} ${label.toLowerCase()} (${unit})`
                }
                onChange={(next) => onChange(api.change(value, side, next, "desktop", linked))}
                onClear={() => {
                  if (kind === "margin")
                    onChange(
                      linked
                        ? Object.fromEntries(
                            PADDING_SIDES.map((item) => [`margin${item}`, undefined]),
                          )
                        : { [`margin${side}`]: undefined },
                    );
                  else onChange(changePadding(value, side, 0, "desktop", linked));
                }}
              />
            </label>
          );
        })}
        <span className={styles.spacingDiagramContent}>{label === "Padding" ? "Content" : "Widget"}</span>
        <button
          type="button"
          className={styles.paddingLink}
          aria-label={`Link ${label.toLowerCase()} sides`}
          aria-pressed={linked}
          title={linked ? "Unlink sides to edit separately" : "Link sides using the top value"}
          onClick={() =>
            onChange(
              linked
                ? { [`${kind}Linked`]: false }
                : api.change(value, "Top", values.Top, "desktop", true),
            )
          }
        >
          <EditorIcon name={linked ? "link" : "unlink"} size={15} />
        </button>
      </div>
    </fieldset>
  );
}
