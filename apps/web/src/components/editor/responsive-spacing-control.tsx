import { useState } from "react";
import type { BlockStyle } from "./mock-data";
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
import {
  deviceOverrides,
  resolveResponsiveStyle,
  resetResponsiveStyle,
  RESPONSIVE_GROUPS,
} from "@/puck/shared/responsive-style";
import { DeviceDropdown, deviceLabel, useResponsiveInspector } from "./responsive-inspector";
import { EditorIcon } from "./editor-icon";
import styles from "./editor-shell.module.css";

export function ResponsiveSpacingControl({
  kind,
  value,
  onChange,
}: {
  kind: "padding" | "margin";
  value: BlockStyle;
  onChange: (patch: Partial<BlockStyle>) => void;
}) {
  const { device, raw, write } = useResponsiveInspector();
  const [draft, setDraft] = useState<{ side: string; text: string; device: string } | null>(null);
  const label = kind === "padding" ? "Padding" : "Margin";
  const values = kind === "padding" ? paddingValues(value) : marginValues(value);
  const unit = kind === "padding" ? paddingUnit(value) : marginUnit(value);
  const margins = marginStyles(value);
  const linked =
    value[`${kind}Linked`] ??
    PADDING_SIDES.every(
      (side) =>
        values[side] === values.Top && (kind !== "margin" || margins[`margin${side}`] !== "auto"),
    );
  const own = raw ? deviceOverrides(raw, device) : {};
  const max = paddingLimit(unit),
    min = kind === "margin" ? -max : 0;
  const change = (side: (typeof PADDING_SIDES)[number], number: number) =>
    onChange(
      kind === "padding"
        ? changePadding(value, side, number, "desktop", linked)
        : changeMargin(value, side, number, "desktop", linked),
    );
  return (
    <fieldset className={styles.paddingControl}>
      <legend className={styles.srOnly}>{label}</legend>
      <div className={styles.paddingHeader}>
        <span>{label}</span>
        <DeviceDropdown label={`${label} device`} />
        <label className={styles.paddingUnit}>
          <span className={styles.srOnly}>{label} unit</span>
          <select
            aria-label={`${label} unit`}
            value={unit}
            onChange={(event) =>
              onChange(
                kind === "padding"
                  ? changePaddingUnit(value, event.target.value as PaddingUnit, "desktop")
                  : changeMarginUnit(value, event.target.value as PaddingUnit, "desktop"),
              )
            }
          >
            <option value="px">px</option>
            <option value="%">%</option>
            <option value="rem">rem</option>
          </select>
        </label>
      </div>
      <div className={`${styles.paddingInputs} ${kind === "padding" ? styles.spacingDiagram : ""}`}>
        {PADDING_SIDES.map((side) => {
          const inherited =
            device !== "desktop" &&
            own[`${kind}${side}`] === undefined &&
            !(kind === "padding" && own.padding !== undefined);
          const automatic = kind === "margin" && margins[`margin${side}`] === "auto";
          const inheritedStyle = raw
            ? resolveResponsiveStyle(raw, device === "mobile" ? "tablet" : "desktop")
            : value;
          const inheritedLength =
            kind === "padding"
              ? `${paddingValues(inheritedStyle)[side]}${paddingUnit(inheritedStyle)}`
              : marginStyles(inheritedStyle)[`margin${side}`];
          return (
            <label key={side}>
              <input
                type="text"
                inputMode="decimal"
                aria-label={`${deviceLabel(device)} ${kind} ${side.toLowerCase()}`}
                data-inherited={inherited || undefined}
                title={
                  inherited
                    ? "Inherited value. Type to override; clear to reset."
                    : `${label} ${side} (${unit})`
                }
                value={
                  draft?.side === side && draft.device === device
                    ? draft.text
                    : automatic || inherited
                      ? ""
                      : values[side]
                }
                placeholder={inherited ? inheritedLength : automatic ? "auto" : undefined}
                onChange={(event) => {
                  const text = event.target.value;
                  setDraft({ side, device, text });
                  if (/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) && Number.isFinite(Number(text)))
                    change(side, Math.min(max, Math.max(min, Number(text))));
                }}
                onBlur={() => {
                  if (draft?.side === side && draft.device === device && draft.text === "") {
                    if (device !== "desktop" && raw && write)
                      write(
                        resetResponsiveStyle(
                          raw,
                          device,
                          linked ? RESPONSIVE_GROUPS[label] : [`${kind}${side}`],
                        ),
                      );
                    else if (kind === "margin")
                      onChange(
                        Object.fromEntries(
                          (linked ? PADDING_SIDES : [side]).map((item) => [
                            `margin${item}`,
                            undefined,
                          ]),
                        ),
                      );
                    else change(side, 0);
                  }
                  setDraft(null);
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
          title={linked ? "Unlink sides" : "Link sides"}
          onClick={() =>
            onChange(
              linked
                ? { [`${kind}Linked`]: false }
                : kind === "padding"
                  ? changePadding(value, "Top", values.Top, "desktop", true)
                  : changeMargin(value, "Top", values.Top, "desktop", true),
            )
          }
        >
          <EditorIcon name={linked ? "link" : "unlink"} size={15} />
        </button>
      </div>
      {device !== "desktop" && (
        <div className={styles.paddingHint}>
          <span>Clear a side to inherit.</span>
          <button
            type="button"
            aria-label={`Reset ${device} ${kind}`}
            disabled={!RESPONSIVE_GROUPS[label].some((key) => own[key] !== undefined)}
            onClick={() =>
              raw && write?.(resetResponsiveStyle(raw, device, RESPONSIVE_GROUPS[label]))
            }
          >
            ↺ Reset
          </button>
        </div>
      )}
    </fieldset>
  );
}
