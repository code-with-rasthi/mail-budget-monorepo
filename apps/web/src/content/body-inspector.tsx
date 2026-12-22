"use client";
import type { BodyProps, BodyStyle } from "./model";
import { BODY_FONTS, BODY_HEADING_LEVELS, DIVIDER_LABEL_LIMIT, bodyHeadingLevel } from "./model";
import { bodyButtonColors, normalizedBodyStyle } from "./render";
import { bodyConfig } from "./config";
import {
  ColorField,
  Disclosure,
  Numeric,
  SelectField,
  TextField,
} from "../components/editor/style-inspector";
import { EditorIcon } from "../components/editor/editor-icon";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./newsletter-editor.module.css";

export function BodyInspector({
  type,
  value,
  onChange,
  disabled,
}: {
  type: keyof BodyProps;
  value: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  disabled: boolean;
}) {
  const field = bodyConfig.components[type].fields?.style;
  const allowed = new Set(field?.type === "object" ? Object.keys(field.objectFields ?? {}) : []);
  const savedStyle = value.style as Partial<BodyStyle> | undefined;
  const style = normalizedBodyStyle(savedStyle, type === "BodyHeading" ? bodyHeadingLevel(value.level) : undefined);
  const change = (patch: Partial<BodyStyle>) => onChange({ style: { ...savedStyle, ...patch } });
  const button = bodyButtonColors();
  const gradient = allowed.has("gradientTo") && savedStyle?.gradientTo !== undefined;
  const transparent = !gradient && style.background === "transparent";
  const backgroundOptions = allowed.has("gradientTo") ? ["Solid", "Transparent", "Gradient"] : ["Solid", "Transparent"];

  return (
    <fieldset className={styles.bodyInspectorFields} disabled={disabled}>
      {allowed.has("align") && (
        <div className={shell.alignmentToolbar}>
          <div>
            {(["left", "center", "right"] as const).map((align) => (
              <button
                key={align}
                type="button"
                aria-label={`Align ${align}`}
                aria-pressed={style.align === align}
                onClick={() => change({ align })}
              >
                <EditorIcon name={`align-${align}`} size={14} />
              </button>
            ))}
          </div>
        </div>
      )}
      <Disclosure title="Content" initialOpen>
        <TextField
          label="Layer name"
          value={String(value.name ?? "")}
          onChange={(name) => onChange({ name })}
        />
        {(type === "BodyText" || type === "BodyList") && (
          <p className={shell.fieldHint}>Select text on the canvas to format it.</p>
        )}
        {type === "BodyHeading" && (
          <>
            <TextField
              label="Heading text"
              value={String(value.html ?? "")}
              onChange={(html) => onChange({ html })}
            />
            <SelectField
              label="Heading level"
              value={String(value.level ?? "h2")}
              options={[...BODY_HEADING_LEVELS]}
              onChange={(level) => onChange({ level })}
            />
          </>
        )}
        {type === "BodyDivider" && (
          <TextField label="Label" value={String(value.label ?? "")} placeholder="Optional"
            onChange={(label) => onChange({ label: label.slice(0, DIVIDER_LABEL_LIMIT) })} />
        )}
        {type === "BodyImage" && (
          <>
            <TextField
              label="Image URL"
              value={String(value.src ?? "")}
              onChange={(src) => onChange({ src })}
            />
            <TextField
              label="Alt text"
              value={String(value.alt ?? "")}
              onChange={(alt) => onChange({ alt })}
            />
          </>
        )}
        {type === "BodyVideo" && (
          <>
            <TextField label="YouTube URL" value={String(value.url ?? "")} onChange={(url) => onChange({ url })} />
            <TextField label="Video title" value={String(value.title ?? "")} onChange={(title) => onChange({ title })} />
            <TextField label="Thumbnail URL (optional)" value={String(value.thumbnail ?? "")} onChange={(thumbnail) => onChange({ thumbnail })} />
            <p className={shell.fieldHint}>Email uses the YouTube thumbnail unless you provide your own.</p>
          </>
        )}
        {type === "BodyButton" && (
          <>
            <TextField
              label="Button label"
              value={String(value.label ?? "")}
              onChange={(label) => onChange({ label })}
            />
            <TextField
              label="Button link"
              value={String(value.href ?? "")}
              onChange={(href) => onChange({ href })}
            />
          </>
        )}
      </Disclosure>
      <Disclosure title="Layout" initialOpen>
        <Numeric
          label="Padding"
          value={style.padding}
          min={0}
          max={80}
          unit="px"
          onChange={(padding) => change({ padding })}
        />
        {allowed.has("gap") && (
          <Numeric
            label="Column gap"
            value={style.gap}
            min={0}
            max={60}
            unit="px"
            onChange={(gap) => change({ gap })}
          />
        )}
      </Disclosure>
      {allowed.has("fontSize") && (
        <Disclosure title="Typography" initialOpen>
          {allowed.has("font") && (
            <SelectField label="Font family" options={[...BODY_FONTS]} value={style.font ?? "Arial"}
              onChange={(font) => change({ font: BODY_FONTS.find((family) => family === font) })} />
          )}
          {allowed.has("fontWeight") && (
            <SelectField label="Font weight" options={["Regular", "Bold"]}
              value={style.fontWeight === 400 ? "Regular" : "Bold"}
              onChange={(weight) => change({ fontWeight: weight === "Regular" ? 400 : 700 })} />
          )}
          {allowed.has("fontStyle") && (
            <SelectField label="Font style" options={["Regular", "Italic"]}
              value={style.fontStyle === "italic" ? "Italic" : "Regular"}
              onChange={(fontStyle) => change({ fontStyle: fontStyle === "Italic" ? "italic" : "normal" })} />
          )}
          <Numeric
            label="Font size"
            value={style.fontSize}
            min={10}
            max={48}
            unit="px"
            onChange={(fontSize) => change({ fontSize })}
          />
          <Numeric
            label="Line height"
            value={style.lineHeight}
            min={1}
            max={3}
            step={0.1}
            onChange={(lineHeight) => change({ lineHeight })}
          />
          {allowed.has("color") && (
            <ColorField label="Color" value={style.color} onChange={(color) => change({ color })} />
          )}
        </Disclosure>
      )}
      {allowed.has("buttonFill") && (
        <Disclosure title="Button colors" initialOpen>
          <ColorField label="Button fill" value={savedStyle?.buttonFill ?? button.backgroundColor}
            onChange={(buttonFill) => change({ buttonFill })} />
          <ColorField label="Button text color" value={savedStyle?.buttonTextColor ?? button.color}
            onChange={(buttonTextColor) => change({ buttonTextColor })} />
        </Disclosure>
      )}
      <Disclosure title="Background" initialOpen>
        <SelectField
          label="Fill"
          options={backgroundOptions}
          value={gradient ? "Gradient" : transparent ? "Transparent" : "Solid"}
          onChange={(fill) => change({
            background: fill === "Transparent" ? "transparent" :
              style.background === "transparent" ? "#FFFFFF" : style.background,
            gradientTo: fill === "Gradient" ? style.gradientTo ?? "#E1E6EE" : undefined,
          })}
        />
        {!transparent && (
          <ColorField
            label={gradient ? "Start color" : "Background"}
            value={savedStyle?.background ?? style.background}
            onChange={(background) => change({ background })}
          />
        )}
        {gradient && (
          <>
            <ColorField
              label="End color"
              value={savedStyle?.gradientTo ?? ""}
              onChange={(gradientTo) => change({ gradientTo })}
            />
            <Numeric label="Gradient angle" value={style.gradientAngle ?? 135} min={0} max={360} unit="°"
              onChange={(gradientAngle) => change({ gradientAngle })} />
          </>
        )}
        {allowed.has("borderWidth") && (
          <>
            <Numeric label="Border width" value={style.borderWidth ?? (type === "BodyDivider" ? 1 : 0)}
              min={type === "BodyDivider" ? 1 : 0} max={8} unit="px"
              onChange={(borderWidth) => change({
                borderWidth,
                ...(type === "BodyDivider" && !savedStyle?.borderColor ? { borderColor: "#DCE5EF" } : {}),
              })} />
            {(!!style.borderWidth || type === "BodyDivider") && (
              <ColorField label="Border color"
                value={savedStyle?.borderColor ?? (type === "BodyDivider" ? "#DCE5EF" : "#E4D8D4")}
                onChange={(borderColor) => change({ borderColor, borderWidth: style.borderWidth ?? 1 })} />
            )}
          </>
        )}
        {allowed.has("radius") && (
          <Numeric
            label="Radius"
            value={style.radius}
            min={0}
            max={40}
            unit="px"
            onChange={(radius) => change({ radius })}
          />
        )}
      </Disclosure>
    </fieldset>
  );
}
