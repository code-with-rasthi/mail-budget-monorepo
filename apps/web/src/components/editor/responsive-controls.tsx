import { useState } from "react";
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
      <select aria-label={label} value={value} onChange={(event) => change(event.target.value)}>
        {choices.map((item) => (
          <option key={item} value={item}>
            {item === "inherit" ? "Inherit desktop" : item}
          </option>
        ))}
      </select>
    </label>
  );
}
function NumberOption({
  label,
  value,
  change,
  placeholder,
}: {
  label: string;
  value: number | undefined;
  change: (value: number | undefined) => void;
  placeholder?: string;
}) {
  return (
    <label>
      <span>{label} (px)</span>
      <input
        aria-label={label}
        type="number"
        min={0}
        max={4000}
        value={value ?? ""}
        placeholder={placeholder || "Inherit desktop"}
        onChange={(event) =>
          change(
            event.target.value === ""
              ? undefined
              : Math.max(0, Math.min(4000, Number(event.target.value))),
          )
        }
      />
    </label>
  );
}
function Device({ phone, setPhone }: { phone: boolean; setPhone: (value: boolean) => void }) {
  return (
    <div className={styles.devices}>
      <button type="button" aria-pressed={!phone} onClick={() => setPhone(false)}>
        Desktop
      </button>
      <button type="button" aria-pressed={phone} onClick={() => setPhone(true)}>
        Phone
      </button>
    </div>
  );
}
export function ResponsiveLayoutControls({ value, onChange }: Props) {
  const [phone, setPhone] = useState(false);
  return (
    <fieldset className={styles.fields}>
      <legend>Responsive layout</legend>
      <Device phone={phone} setPhone={setPhone} />
      {!phone ? (
        <>
          <NumberOption
            label="Minimum height"
            value={value.minHeight ?? 0}
            change={(minHeight) => onChange({ minHeight })}
          />
          <Choice
            label="Content alignment"
            value={value.contentAlign || "stretch"}
            choices={["left", "center", "right", "stretch"]}
            change={(contentAlign) =>
              onChange({ contentAlign: contentAlign as BlockStyle["contentAlign"] })
            }
          />
          <small>Use the alignment toolbar above for desktop vertical placement.</small>
        </>
      ) : (
        <>
          <NumberOption
            label="Phone minimum height"
            value={value.minHeightMobile}
            placeholder={String(value.minHeight || 0)}
            change={(minHeightMobile) => onChange({ minHeightMobile })}
          />
          <Choice
            label="Phone vertical alignment"
            value={value.verticalAlignMobile || "inherit"}
            choices={["inherit", "top", "middle", "bottom"]}
            change={(next) =>
              onChange({
                verticalAlignMobile:
                  next === "inherit" ? undefined : (next as BlockStyle["verticalAlignMobile"]),
              })
            }
          />
          <Choice
            label="Phone content alignment"
            value={value.contentAlignMobile || "inherit"}
            choices={["inherit", "left", "center", "right", "stretch"]}
            change={(next) =>
              onChange({
                contentAlignMobile:
                  next === "inherit" ? undefined : (next as BlockStyle["contentAlignMobile"]),
              })
            }
          />
          <Choice
            label="Phone direction"
            value={value.directionMobile || "inherit"}
            choices={["inherit", "Vertical", "Horizontal", "Grid"]}
            change={(next) =>
              onChange({
                directionMobile:
                  next === "inherit" ? undefined : (next as BlockStyle["directionMobile"]),
              })
            }
          />
          <Choice
            label="Phone width"
            value={value.widthModeMobile || "inherit"}
            choices={["inherit", "Fill", "Hug", "Fixed"]}
            change={(next) =>
              onChange({
                widthModeMobile:
                  next === "inherit" ? undefined : (next as BlockStyle["widthModeMobile"]),
              })
            }
          />
          {value.widthModeMobile === "Fixed" && (
            <NumberOption
              label="Phone fixed width"
              value={value.widthMobile ?? 320}
              change={(widthMobile) => onChange({ widthMobile })}
            />
          )}
          <NumberOption
            label="Phone maximum width"
            value={value.maxWidthMobile}
            placeholder="0 = no maximum"
            change={(maxWidthMobile) => onChange({ maxWidthMobile })}
          />
          <button
            type="button"
            onClick={() =>
              onChange({
                minHeightMobile: undefined,
                verticalAlignMobile: undefined,
                contentAlignMobile: undefined,
                directionMobile: undefined,
                widthModeMobile: undefined,
                widthMobile: undefined,
                maxWidthMobile: undefined,
              })
            }
          >
            Reset phone layout
          </button>
        </>
      )}
    </fieldset>
  );
}
export function BackgroundImageControls({ value, onChange }: Props) {
  const [phone, setPhone] = useState(false);
  const inherited = phone && value.backgroundMobileMode !== "custom";
  return (
    <div className={styles.fields}>
      <Device phone={phone} setPhone={setPhone} />
      {phone && (
        <Choice
          label="Phone background image"
          value={value.backgroundMobileMode || "inherit"}
          choices={["inherit", "custom", "none"]}
          change={(next) =>
            onChange({ backgroundMobileMode: next as BlockStyle["backgroundMobileMode"] })
          }
        />
      )}
      {!inherited && (
        <label>
          <span>{phone ? "Phone image URL" : "Background image URL"}</span>
          <input
            type="text"
            aria-label={phone ? "Phone image URL" : "Background image URL"}
            maxLength={4096}
            placeholder="/editor/landscape.svg"
            value={(phone ? value.backgroundImageMobile : value.backgroundImage) || ""}
            onChange={(event) =>
              onChange(
                phone
                  ? { backgroundImageMobile: event.target.value }
                  : { backgroundImage: event.target.value },
              )
            }
          />
        </label>
      )}
      {(!phone || value.backgroundMobileMode !== "none") && (
        <>
          <Choice
            label={phone ? "Phone background size" : "Background size"}
            value={
              (phone ? value.backgroundSizeMobile : value.backgroundSize) ||
              (phone ? "inherit" : "cover")
            }
            choices={[...(phone ? ["inherit"] : []), "cover", "contain", "auto"]}
            change={(next) =>
              onChange(
                phone
                  ? {
                      backgroundSizeMobile:
                        next === "inherit"
                          ? undefined
                          : (next as BlockStyle["backgroundSizeMobile"]),
                    }
                  : { backgroundSize: next as BlockStyle["backgroundSize"] },
              )
            }
          />
          <Choice
            label={phone ? "Phone background position" : "Background position"}
            value={
              (phone ? value.backgroundPositionMobile : value.backgroundPosition) ||
              (phone ? "inherit" : "center center")
            }
            choices={[...(phone ? ["inherit"] : []), ...BACKGROUND_POSITIONS]}
            change={(next) =>
              onChange(
                phone
                  ? { backgroundPositionMobile: next === "inherit" ? undefined : next }
                  : { backgroundPosition: next },
              )
            }
          />
          <Choice
            label={phone ? "Phone background repeat" : "Background repeat"}
            value={
              (phone ? value.backgroundRepeatMobile : value.backgroundRepeat) ||
              (phone ? "inherit" : "no-repeat")
            }
            choices={[...(phone ? ["inherit"] : []), "no-repeat", "repeat", "repeat-x", "repeat-y"]}
            change={(next) =>
              onChange(
                phone
                  ? {
                      backgroundRepeatMobile:
                        next === "inherit"
                          ? undefined
                          : (next as BlockStyle["backgroundRepeatMobile"]),
                    }
                  : { backgroundRepeat: next as BlockStyle["backgroundRepeat"] },
              )
            }
          />
        </>
      )}
      <small>
        Phone inherits desktop unless overridden. Background images are decorative; use an Image
        block for meaningful images with alt text.
      </small>
    </div>
  );
}
