import { useResponsiveInspector } from "./responsive-inspector";
import { ResponsiveSpacingControl } from "./responsive-spacing-control";
import { useState } from "react";
import {
  PADDING_SIDES,
  changePadding,
  changePaddingUnit,
  hasPhonePadding,
  paddingLimit,
  paddingUnit,
  paddingValues,
  resetPhonePadding,
  type PaddingDevice,
  type PaddingUnit,
} from "@/puck/shared/padding";
import {
  changeMargin,
  changeMarginUnit,
  hasPhoneMargin,
  marginStyles,
  marginUnit,
  marginValues,
  resetPhoneMargin,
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

export function SpacingControl(props: {
  kind: "padding" | "margin";
  value: BlockStyle;
  onChange: (patch: Partial<BlockStyle>) => void;
  email?: boolean;
}) {
  const { enabled } = useResponsiveInspector();
  return enabled && !props.email ? (
    <ResponsiveSpacingControl {...props} />
  ) : (
    <LegacySpacingControl {...props} />
  );
}

function LegacySpacingControl({
  kind,
  value,
  onChange,
  email = false,
}: {
  kind: "padding" | "margin";
  value: BlockStyle;
  onChange: (patch: Partial<BlockStyle>) => void;
  email?: boolean;
}) {
  const [device, setDevice] = useState<PaddingDevice>("desktop");
  const api =
    kind === "padding"
      ? {
          values: paddingValues,
          unit: paddingUnit,
          change: changePadding,
          hasPhone: hasPhonePadding,
          reset: resetPhonePadding,
        }
      : {
          values: marginValues,
          unit: marginUnit,
          change: changeMargin,
          hasPhone: hasPhoneMargin,
          reset: resetPhoneMargin,
        };
  const label = kind === "padding" ? "Padding" : "Margin";
  const values = api.values(value, device);
  const unit = api.unit(value, device);
  const desktopMargins = marginStyles(value);
  const renderedMargins = marginStyles(value, device);
  const linked =
    value[`${kind}Linked${device === "phone" ? "Mobile" : ""}`] ??
    PADDING_SIDES.every(
      (side) =>
        values[side] === values.Top &&
        (kind === "padding" || renderedMargins[`margin${side}`] !== "auto"),
    );
  const max = paddingLimit(unit, email);
  const min = kind === "margin" ? -max : 0;
  return (
    <fieldset className={styles.paddingControl}>
      <legend className={styles.srOnly}>{label}</legend>
      <div className={styles.paddingHeader}>
        <span>{label}</span>
        {!email && (
          <div className={styles.paddingDevices} aria-label={`${label} device`}>
            {(["desktop", "phone"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-label={`Edit ${item} ${kind}`}
                aria-pressed={device === item}
                title={`${item === "desktop" ? "Desktop" : "Phone"} ${kind}`}
                onClick={() => setDevice(item)}
              >
                <EditorIcon name={item} size={13} />
              </button>
            ))}
          </div>
        )}
        <label className={styles.paddingUnit}>
          <span className={styles.srOnly}>{label} unit</span>
          <select
            aria-label={`${label} unit`}
            value={unit}
            title="Choose px, %, or rem. Numbers are kept within the supported range."
            onChange={(event) =>
              onChange(
                kind === "padding"
                  ? changePaddingUnit(value, event.target.value as PaddingUnit, device, email)
                  : changeMarginUnit(value, event.target.value as PaddingUnit, device),
              )
            }
          >
            <option value="px">px</option>
            <option value="%">%</option>
            <option value="rem">rem</option>
          </select>
          <EditorIcon name="chevron" size={10} />
        </label>
      </div>
      <div className={`${styles.paddingInputs} ${kind === "padding" ? styles.spacingDiagram : ""}`}>
        {PADDING_SIDES.map((side) => {
          const inherited = device === "phone" && value[`${kind}${side}Mobile`] === undefined;
          const automatic = kind === "margin" && renderedMargins[`margin${side}`] === "auto";
          const inheritedValue =
            kind === "padding"
              ? `${paddingValues(value)[side]}${paddingUnit(value)}`
              : desktopMargins[`margin${side}`];
          return (
            <label key={side}>
              <SpacingValue
                key={`${device}-${unit}`}
                label={`${device === "phone" ? `Phone ${kind}` : label} ${side.toLowerCase()}`}
                min={min}
                max={max}
                value={inherited || automatic ? "" : values[side]}
                placeholder={inherited ? inheritedValue : automatic ? "auto" : undefined}
                title={
                  inherited
                    ? `Inherited from desktop: ${inheritedValue}`
                    : automatic
                      ? "Automatic margin for alignment. Clear this side to restore it."
                      : `${side} ${kind} (${unit})`
                }
                onChange={(next) => onChange(api.change(value, side, next, device, linked))}
                onClear={() => {
                  if (device === "phone")
                    onChange(linked ? api.reset() : { [`${kind}${side}Mobile`]: undefined });
                  else if (kind === "margin")
                    onChange(
                      linked
                        ? Object.fromEntries(
                            PADDING_SIDES.map((item) => [`margin${item}`, undefined]),
                          )
                        : { [`margin${side}`]: undefined },
                    );
                  else onChange(changePadding(value, side, 0, device, linked));
                }}
              />
              <span>{side}</span>
            </label>
          );
        })}
        {kind === "padding" && <span className={styles.spacingDiagramContent}>Content</span>}
        <button
          type="button"
          className={styles.paddingLink}
          aria-label={`Link ${kind} sides`}
          aria-pressed={linked}
          title={linked ? "Unlink sides to edit separately" : "Link sides using the top value"}
          onClick={() =>
            onChange(
              linked
                ? device === "phone"
                  ? { [`${kind}LinkedMobile`]: false }
                  : { [`${kind}Linked`]: false }
                : api.change(value, "Top", values.Top, device, true),
            )
          }
        >
          <EditorIcon name={linked ? "link" : "unlink"} size={15} />
        </button>
      </div>
      {device === "phone" && (
        <div className={styles.paddingHint}>
          <span>Empty sides inherit desktop.</span>
          <button
            type="button"
            disabled={!api.hasPhone(value)}
            onClick={() => onChange(api.reset())}
            aria-label={`Reset phone ${kind}`}
          >
            Reset
          </button>
        </div>
      )}
    </fieldset>
  );
}
