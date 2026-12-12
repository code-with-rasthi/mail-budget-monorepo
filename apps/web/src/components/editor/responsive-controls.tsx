import type { BlockStyle } from "./mock-data";
import { BACKGROUND_POSITIONS } from "../../puck/website/background";
import styles from "./responsive-controls.module.css";
type Props = { value: BlockStyle; onChange: (patch: Partial<BlockStyle>) => void };
function Choice({
  label,
  value,
  choices,
  change,
}: {
  label: string;
  value: string;
  choices: string[];
  change: (value: string) => void;
}) {
  return (
    <label>
      <span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {choices.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
    </label>
  );
}
export function ResponsiveLayoutControls({ value, onChange }: Props) {
  return (
    <div className={styles.fields}>
      <Choice
        label="Content alignment"
        value={value.contentAlign || (value.direction === "Horizontal" ? "center" : "stretch")}
        choices={["left", "center", "right", "stretch"]}
        change={(contentAlign) =>
          onChange({ contentAlign: contentAlign as BlockStyle["contentAlign"] })
        }
      />
    </div>
  );
}
export function BackgroundImageControls({ value, onChange }: Props) {
  return (
    <div className={styles.fields}>
      <label>
        <span>Background image URL</span>
        <input
          aria-label="Background image URL"
          value={value.backgroundImage || ""}
          maxLength={4096}
          placeholder="/editor/landscape.svg"
          onChange={(e) => onChange({ backgroundImage: e.target.value })}
        />
      </label>
      <Choice
        label="Background size"
        value={value.backgroundSize || "cover"}
        choices={["cover", "contain", "auto"]}
        change={(next) => onChange({ backgroundSize: next as BlockStyle["backgroundSize"] })}
      />
      <Choice
        label="Background position"
        value={value.backgroundPosition || "center center"}
        choices={BACKGROUND_POSITIONS}
        change={(backgroundPosition) => onChange({ backgroundPosition })}
      />
      <Choice
        label="Background repeat"
        value={value.backgroundRepeat || "no-repeat"}
        choices={["no-repeat", "repeat", "repeat-x", "repeat-y"]}
        change={(next) => onChange({ backgroundRepeat: next as BlockStyle["backgroundRepeat"] })}
      />
      <small>Clear the image URL to remove it on this device. Reset Background to inherit.</small>
    </div>
  );
}
