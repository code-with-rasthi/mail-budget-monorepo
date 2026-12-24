import {
  BUTTON_ICONS,
  normalizeButtonIcon,
  type ButtonIconName,
} from "@/puck/website/button-icons";
import { ButtonIconGlyph } from "@/puck/website/button-icon";
import {
  normalizeButtonIconStyle,
  normalizeButtonHover,
  type ButtonIconStyle,
  type ButtonHoverStyle,
} from "@/puck/website/button-style";
import { ColorField, Numeric, SelectField } from "./style-inspector";
import { ColorMenuField } from "./color-picker";
import styles from "./button-controls.module.css";

export function ButtonIconPicker({
  value,
  onChange,
  label = "Button icon",
  compact = false,
}: {
  value?: ButtonIconName;
  onChange: (value: ButtonIconName) => void;
  label?: string;
  compact?: boolean;
}) {
  const selected = normalizeButtonIcon(value);
  if (compact) {
    return (
      <label className={styles.control}>
        <span>{label}</span>
        <span className={styles.inlinePicker}>
          <select
            value={selected}
            onChange={(event) => onChange(normalizeButtonIcon(event.target.value))}
          >
            <option value="none">None</option>
            {BUTTON_ICONS.map((icon) => (
              <option key={icon.id} value={icon.id}>
                {icon.label}
              </option>
            ))}
          </select>
          <ButtonIconGlyph name={selected} />
        </span>
      </label>
    );
  }
  return (
    <div className={styles.control}>
      <div className={styles.iconGrid} role="group" aria-label={label}>
        <button
          type="button"
          className={`${styles.iconChoice} ${styles.none}`}
          aria-pressed={selected === "none"}
          onClick={() => onChange("none")}
        >
          None
        </button>
        {BUTTON_ICONS.map((icon) => (
          <button
            key={icon.id}
            type="button"
            className={styles.iconChoice}
            aria-label={`Use ${icon.label.toLowerCase()} icon`}
            aria-pressed={selected === icon.id}
            onClick={() => onChange(icon.id)}
          >
            <ButtonIconGlyph name={icon.id} />
            <span>{icon.label}</span>
          </button>
        ))}
      </div>
      <small>Icons are decorative; the button label remains its accessible name.</small>
    </div>
  );
}

export function ButtonIconStyleControl({
  value,
  onChange,
}: {
  value?: Partial<ButtonIconStyle>;
  onChange: (value: Partial<ButtonIconStyle>) => void;
}) {
  const style = normalizeButtonIconStyle(value);
  return (
    <div className={styles.control}>
      <small>Icon settings apply across desktop, tablet and mobile.</small>
      <SelectField
        label="Icon position"
        value={style.position === "before" ? "Before text" : "After text"}
        options={["Before text", "After text"]}
        onChange={(next) =>
          onChange({ ...value, position: next === "After text" ? "after" : "before" })
        }
      />
      <Numeric
        label="Icon size"
        value={style.size}
        min={8}
        max={64}
        unit="px"
        onChange={(size) => onChange({ ...value, size })}
      />
      <Numeric
        label="Icon spacing"
        value={style.gap}
        min={0}
        max={64}
        unit="px"
        onChange={(gap) => onChange({ ...value, gap })}
      />
      <SelectField
        label="Icon colour"
        value={style.colorMode === "custom" ? "Custom" : "Match text"}
        options={["Match text", "Custom"]}
        onChange={(next) =>
          onChange({ ...value, colorMode: next === "Custom" ? "custom" : "inherit" })
        }
      />
      {style.colorMode === "custom" && (
        <ColorField
          label="Custom icon colour"
          value={value?.color ?? style.color}
          onChange={(color) => onChange({ ...value, color })}
        />
      )}
      <button type="button" className={styles.reset} onClick={() => onChange({})}>
        Reset icon styling
      </button>
    </div>
  );
}

const hoverLabels = {
  background: "Hover background",
  color: "Hover text colour",
  borderColor: "Hover border colour",
  iconColor: "Hover icon colour",
} as const;
const fallback = {
  background: "#173B66",
  color: "#FFFFFF",
  borderColor: "#173B66",
  iconColor: "#FFFFFF",
};
export function ButtonHoverControl({
  value,
  onChange,
  allowIconColour = true,
  baseBackground,
}: {
  value?: Partial<ButtonHoverStyle>;
  onChange: (value: Partial<ButtonHoverStyle>) => void;
  allowIconColour?: boolean;
  baseBackground?: string;
}) {
  const hover = normalizeButtonHover(value);
  const remove = (key: keyof ButtonHoverStyle) => {
    const next = { ...value };
    delete next[key];
    onChange(next);
  };
  return (
    <div className={styles.control}>
      <ColorMenuField label="Color" value={hover.enabled ? hover.background ?? baseBackground : baseBackground}
        allowTransparent onChange={(background) => onChange({ ...value, enabled: true, background })} />
      <SelectField label="Motion" value={hover.enabled && hover.motion === "lift" ? "Lift up" : "None"}
        options={["None", "Lift up"]} onChange={(motion) => motion === "Lift up"
          ? onChange({ ...value, enabled: true, motion: "lift" }) : remove("motion")} />
      <details className={styles.hoverDetails}>
        <summary>More hover settings</summary>
        <div className={styles.control}>
          <label className={styles.toggle}>
            <input type="checkbox" checked={hover.enabled}
              onChange={(event) => onChange({ ...value, enabled: event.target.checked })} />
            Enable custom hover
          </label>
          {value?.background !== undefined && <button type="button" className={styles.reset} onClick={() => remove("background")}>
            Use default color
          </button>}
          {(Object.keys(hoverLabels) as (keyof typeof hoverLabels)[])
            .filter((key) => key !== "background" && (key !== "iconColor" || allowIconColour))
            .map((key) => {
              const authored = value?.[key] !== undefined;
              return (
                <div className={styles.override} key={key}>
                  <label className={styles.toggle}>
                    <input
                      type="checkbox"
                      checked={authored}
                      onChange={(event) =>
                        event.target.checked
                          ? onChange({ ...value, enabled: true, [key]: fallback[key] })
                          : remove(key)
                      }
                    />
                    Customize {hoverLabels[key].toLowerCase()}
                  </label>
                  {authored && (
                    <ColorField
                      label={hoverLabels[key]}
                      value={value?.[key] ?? fallback[key]}
                      onChange={(next) => onChange({ ...value, [key]: next })}
                    />
                  )}
                  {authored && key === "borderColor" && (
                    <small>
                      Uses the normal border width. Set a border width in Style to make it visible.
                    </small>
                  )}
                </div>
              );
            })}
          <SelectField
            label="Hover shadow"
            value={hover.shadow ?? "Use normal"}
            options={["Use normal", "None", "Soft", "Medium", "Strong"]}
            onChange={(next) =>
              next === "Use normal"
                ? remove("shadow")
                : onChange({ ...value, enabled: true, shadow: next as ButtonHoverStyle["shadow"] })
            }
          />
          <Numeric
            label="Hover transition"
            value={hover.duration}
            min={0}
            max={2000}
            unit="ms"
            onChange={(duration) => onChange({ ...value, duration })}
          />
          {value && Object.keys(value).length > 0 && (
            <button type="button" className={styles.reset} onClick={() => onChange({})}>Reset hover styling</button>
          )}
        </div>
      </details>
    </div>
  );
}

export function SignupIconToggle({
  value,
  onChange,
}: {
  value?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className={styles.toggle}>
      <input
        type="checkbox"
        checked={value !== false}
        onChange={(event) => onChange(event.target.checked)}
      />
      Show signup icon
    </label>
  );
}
