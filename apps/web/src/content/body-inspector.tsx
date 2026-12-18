"use client";
import type { BodyProps, BodyStyle } from "./model";
import { BODY_HEADING_LEVELS, bodyHeadingLevel } from "./model";
import { normalizedBodyStyle } from "./render";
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
      <Disclosure title="Background" initialOpen>
        <ColorField
          label="Background"
          value={style.background}
          onChange={(background) => change({ background })}
        />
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
