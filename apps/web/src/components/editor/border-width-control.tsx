import { BORDER_WIDTH_FIELDS, borderWidths } from "@/puck/shared/border";
import { deviceOverrides, resetResponsiveStyle } from "@/puck/shared/responsive-style";
import type { BlockStyle } from "./mock-data";
import { useResponsiveInspector } from "./responsive-inspector";
import styles from "./editor-shell.module.css";

export function BorderWidthControl({
  value,
  onChange,
}: {
  value: BlockStyle;
  onChange: (patch: Partial<BlockStyle>) => void;
}) {
  const { enabled, device, raw, write } = useResponsiveInspector();
  const responsiveDevice = enabled && device !== "desktop";
  const own = raw ? deviceOverrides(raw, device) : {};
  const widths = borderWidths(value);

  return (
    <fieldset className={styles.paddingControl}>
      <legend className={styles.srOnly}>Border widths</legend>
      <div className={styles.paddingHeader}>
        <span>Border width</span>
        <span className={styles.paddingUnit}>px</span>
      </div>
      <div className={styles.spacingDiagram}>
        {BORDER_WIDTH_FIELDS.map(([side, key]) => {
          const inherited =
            responsiveDevice && own[key] === undefined && own.borderWidth === undefined;
          return (
            <label key={key}>
              <input
                type="number"
                min={0}
                max={12}
                step="any"
                aria-label={side + " border width"}
                data-inherited={inherited || undefined}
                value={inherited ? "" : widths[key]}
                placeholder={inherited ? String(widths[key]) : undefined}
                title={
                  inherited
                    ? "Inherited width. Enter a value to override."
                    : side + " border width (px)"
                }
                onChange={(event) => {
                  if (!event.target.value) {
                    if (responsiveDevice && raw && write)
                      write(resetResponsiveStyle(raw, device, [key]));
                    else onChange({ [key]: undefined });
                  } else if (Number.isFinite(event.target.valueAsNumber)) {
                    onChange({ [key]: Math.min(12, Math.max(0, event.target.valueAsNumber)) });
                  }
                }}
              />
            </label>
          );
        })}
        <span className={styles.spacingDiagramContent}>Content</span>
      </div>
    </fieldset>
  );
}
