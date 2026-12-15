import type { BlockStyle } from "./mock-data";
import { BACKGROUND_POSITIONS } from "../../puck/website/background";
import {
  CONTENT_JUSTIFICATIONS,
  ITEM_ALIGNMENTS,
  layoutAlignment,
} from "../../puck/shared/responsive-layout";
import styles from "./responsive-controls.module.css";
type Props = { value: BlockStyle; onChange: (patch: Partial<BlockStyle>) => void };
function Choice({
  label,
  value,
  choices,
  labels,
  change,
}: {
  label: string;
  value: string;
  choices: readonly string[];
  labels?: Partial<Record<string, string>>;
  change: (value: string) => void;
}) {
  return (
    <label>
      <span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {choices.map((item) => (
          <option key={item} value={item}>
            {labels?.[item] ?? item}
          </option>
        ))}
      </select>
    </label>
  );
}
const horizontalLabels = { start: "Left", center: "Center", end: "Right", stretch: "Stretch" };
const verticalLabels = { start: "Top", center: "Center", end: "Bottom", stretch: "Stretch" };
const distributionLabels = {
  "space-between": "Space between",
  "space-around": "Space around",
  "space-evenly": "Space evenly",
};

export function ResponsiveLayoutControls({ value, onChange }: Props) {
  const grid = value.direction === "Grid";
  const row = value.direction === "Horizontal";
  const { alignItems, justifyItems, justifyContent } = layoutAlignment(value);
  return (
    <div className={styles.fields}>
      <Choice
        label="Align items"
        value={alignItems.replace("flex-", "")}
        choices={ITEM_ALIGNMENTS}
        labels={row || grid ? verticalLabels : horizontalLabels}
        change={(next) => onChange({ alignItems: next as BlockStyle["alignItems"] })}
      />
      {grid ? (
        <Choice
          label="Justify items"
          value={justifyItems === "normal" ? "stretch" : justifyItems}
          choices={ITEM_ALIGNMENTS}
          labels={horizontalLabels}
          change={(next) => onChange({ justifyItems: next as BlockStyle["justifyItems"] })}
        />
      ) : (
        <Choice
          label="Justify content"
          value={justifyContent === "normal" ? "start" : justifyContent}
          choices={CONTENT_JUSTIFICATIONS}
          labels={{ ...(row ? horizontalLabels : verticalLabels), ...distributionLabels }}
          change={(next) => onChange({ justifyContent: next as BlockStyle["justifyContent"] })}
        />
      )}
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
