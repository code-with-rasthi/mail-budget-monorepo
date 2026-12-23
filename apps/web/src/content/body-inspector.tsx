"use client";
import type { BodyProps, BodyStyle } from "./model";
import { BODY_FONTS, DIVIDER_LABEL_LIMIT, bodyHeadingLevel } from "./model";
import { HEADING_LEVEL_OPTIONS } from "../puck/shared/heading-levels";
import { bodyButtonColors, decodeEntities, escapeContent, normalizedBodyStyle } from "./render";
import { bodyConfig } from "./config";
import { useEmailAppearance } from "../puck/newsletter/email-appearance-context";
import { emailFontRole } from "../puck/newsletter/email-appearance";
import {
  ColorField,
  Disclosure,
  Numeric,
  RangeField,
  SegmentedField,
  SelectField,
  TextField,
} from "../components/editor/style-inspector";
import { InlineLink, InlineLook } from "../components/editor/inline-inspector";
import { ImageInput } from "../components/editor/website-image-input";
import { replaceImageSource } from "../puck/shared/image-crop";
import { PostColumnsControls } from "./post-columns-controls";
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
  const appearance = useEmailAppearance();
  const inherited = appearance?.[emailFontRole(type)];
  const fontLabel = inherited ? `Email font (${inherited})` : "Email font";
  const style = normalizedBodyStyle(
    savedStyle,
    type === "BodyHeading" ? bodyHeadingLevel(value.level) : undefined,
  );
  const change = (patch: Partial<BodyStyle>) => onChange({ style: { ...savedStyle, ...patch } });
  const button = bodyButtonColors();
  const gradient = allowed.has("gradientTo") && savedStyle?.gradientTo !== undefined;
  const transparent = !gradient && style.background === "transparent";
  const backgroundOptions = allowed.has("gradientTo")
    ? ["Solid", "Transparent", "Gradient"]
    : ["Solid", "Transparent"];

  const copy = ["BodyText", "BodyHeading", "BodyList"].includes(type);
  const image = type === "BodyImage";
  const isButton = type === "BodyButton";
  const id = String(value.id ?? "");
  const alignment = allowed.has("align") && (
    <SegmentedField
      label="Align"
      value={style.align}
      options={[
        { value: "left", label: "Left", icon: "align-left" },
        { value: "center", label: "Center", icon: "align-center" },
        { value: "right", label: "Right", icon: "align-right" },
      ]}
      onChange={(align) => change({ align: align as BodyStyle["align"] })}
    />
  );
  const content = (
    <Disclosure
      title={image ? "Picture" : isButton ? "Button" : type === "BodyVideo" ? "Video" : "Content"}
      initialOpen={!copy}
      summary={String(value.name ?? "")}
    >
      <TextField
        label="Layer name"
        value={String(value.name ?? "")}
        onChange={(name) => onChange({ name })}
      />
      {(type === "BodyText" || type === "BodyList" || type === "BodyHeading") && (
        <p className={shell.fieldHint}>Select text on the canvas to format it.</p>
      )}
      {type === "BodyHeading" && (
        <>
          {typeof value.html === "string" && !/<[^>]+>/.test(value.html) && (
            <TextField
              label="Heading text"
              value={decodeEntities(value.html)}
              onChange={(text) => onChange({ html: escapeContent(text) })}
            />
          )}
        </>
      )}
      {type === "BodyDivider" && (
        <TextField
          label="Label"
          value={String(value.label ?? "")}
          placeholder="Optional"
          onChange={(label) => onChange({ label: label.slice(0, DIVIDER_LABEL_LIMIT) })}
        />
      )}
      {type === "BodyImage" && (
        <>
          <ImageInput compact allowRemove disabled={disabled} src={String(value.src ?? "")}
            onChange={(src) => onChange(replaceImageSource(src))} />
          <TextField
            label="Image URL"
            value={String(value.src ?? "")}
            onChange={(src) => onChange(replaceImageSource(src))}
          />
          <TextField
            label="Describe the picture"
            value={String(value.alt ?? "")}
            onChange={(alt) => onChange({ alt })}
          />
        </>
      )}
      {type === "BodyVideo" && (
        <>
          <TextField
            label="YouTube URL"
            value={String(value.url ?? "")}
            onChange={(url) => onChange({ url })}
          />
          <TextField
            label="Video title"
            value={String(value.title ?? "")}
            onChange={(title) => onChange({ title })}
          />
          <TextField
            label="Thumbnail URL (optional)"
            value={String(value.thumbnail ?? "")}
            onChange={(thumbnail) => onChange({ thumbnail })}
          />
          <p className={shell.fieldHint}>
            Email uses the YouTube thumbnail unless you provide your own.
          </p>
        </>
      )}
      {type === "BodyButton" && (
        <>
          <TextField
            label="Text"
            value={String(value.label ?? "")}
            onChange={(label) => onChange({ label })}
          />
          <TextField
            label="Goes to"
            value={String(value.href ?? "")}
            onChange={(href) => onChange({ href })}
          />
        </>
      )}
    </Disclosure>
  );
  const layout = (
    <Disclosure
      title="Layout"
      summary={style.padding + " px padding"}
      initialOpen={!copy && !image && !isButton}
    >
      {!allowed.has("fontSize") && alignment}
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
  );
  const typography = allowed.has("fontSize") && (
    <Disclosure
      title="Typography"
      initialOpen={!isButton}
      summary={(style.font ?? inherited ?? "Arial") + ", " + style.fontSize}
    >
      {type === "BodyHeading" && (
        <SelectField
          label="Style"
          value={bodyHeadingLevel(value.level)}
          options={HEADING_LEVEL_OPTIONS}
          onChange={(level) => onChange({ level })}
        />
      )}
      {allowed.has("font") && (
        <SelectField
          label="Font family"
          options={appearance ? [fontLabel, ...BODY_FONTS] : BODY_FONTS}
          value={style.font ?? (appearance ? fontLabel : "Arial")}
          onChange={(font) => change({ font: BODY_FONTS.find((family) => family === font) })}
        />
      )}
      {allowed.has("fontWeight") && (
        <SelectField
          label="Font weight"
          options={["Regular", "Bold"]}
          value={style.fontWeight === 400 ? "Regular" : "Bold"}
          onChange={(weight) => change({ fontWeight: weight === "Regular" ? 400 : 700 })}
        />
      )}
      {allowed.has("fontStyle") && (
        <SelectField
          label="Font style"
          options={["Regular", "Italic"]}
          value={style.fontStyle === "italic" ? "Italic" : "Regular"}
          onChange={(fontStyle) =>
            change({ fontStyle: fontStyle === "Italic" ? "italic" : "normal" })
          }
        />
      )}
      <Numeric
        label="Font size"
        value={style.fontSize}
        min={10}
        max={48}
        unit="px"
        onChange={(fontSize) => change({ fontSize })}
      />
      <RangeField
        label="Line height"
        value={style.lineHeight}
        min={1}
        max={3}
        step={0.1}
        onChange={(lineHeight) => change({ lineHeight })}
      />
      {allowed.has("color") && (
        <ColorField
          label="Color"
          value={style.color}
          contrastColor={!gradient && !transparent ? style.background : undefined}
          onChange={(color) => change({ color })}
        />
      )}
      {alignment}
      {copy && <InlineLook id={id} />}
    </Disclosure>
  );
  const buttonStyle = allowed.has("buttonFill") && (
    <Disclosure title="Style" initialOpen>
      <ColorField
        label="Button fill"
        value={savedStyle?.buttonFill ?? button.backgroundColor}
        contrastColor={savedStyle?.buttonTextColor ?? button.color}
        onChange={(buttonFill) => change({ buttonFill })}
      />
      <ColorField
        label="Button text color"
        value={savedStyle?.buttonTextColor ?? button.color}
        contrastColor={savedStyle?.buttonFill ?? button.backgroundColor}
        onChange={(buttonTextColor) => change({ buttonTextColor })}
      />
    </Disclosure>
  );
  const background = (
    <Disclosure
      title="Background"
      initialOpen={type === "BodyContainer"}
      summary={gradient ? "Gradient" : transparent ? "None" : "Color"}
    >
      <SelectField
        label="Fill"
        options={backgroundOptions}
        value={gradient ? "Gradient" : transparent ? "Transparent" : "Solid"}
        onChange={(fill) =>
          change({
            background:
              fill === "Transparent"
                ? "transparent"
                : style.background === "transparent"
                  ? "#FFFFFF"
                  : style.background,
            gradientTo: fill === "Gradient" ? (style.gradientTo ?? "#E1E6EE") : undefined,
          })
        }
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
          <Numeric
            label="Gradient angle"
            value={style.gradientAngle ?? 135}
            min={0}
            max={360}
            unit="°"
            onChange={(gradientAngle) => change({ gradientAngle })}
          />
        </>
      )}
    </Disclosure>
  );
  const border = allowed.has("borderWidth") && (
    <Disclosure
      title="Border"
      summary={style.borderWidth ? style.borderWidth + " px" : "None"}
      add={!style.borderWidth}
    >
      <Numeric
        label="Border width"
        value={style.borderWidth ?? (type === "BodyDivider" ? 1 : 0)}
        min={type === "BodyDivider" ? 1 : 0}
        max={8}
        unit="px"
        onChange={(borderWidth) =>
          change({
            borderWidth,
            ...(type === "BodyDivider" && !savedStyle?.borderColor
              ? { borderColor: "#DCE5EF" }
              : {}),
          })
        }
      />
      {(!!style.borderWidth || type === "BodyDivider") && (
        <ColorField
          label="Border color"
          value={savedStyle?.borderColor ?? (type === "BodyDivider" ? "#DCE5EF" : "#E4D8D4")}
          onChange={(borderColor) => change({ borderColor, borderWidth: style.borderWidth ?? 1 })}
        />
      )}
    </Disclosure>
  );
  const corners = allowed.has("radius") && (
    <Disclosure
      title={image ? "Fit" : "Corners"}
      summary={style.radius + " px"}
      initialOpen={image || isButton}
    >
      <RangeField
        label="Radius"
        value={style.radius}
        min={0}
        max={40}
        unit="px"
        onChange={(radius) => change({ radius })}
      />
    </Disclosure>
  );

  return (
    <fieldset className={styles.bodyInspectorFields} disabled={disabled}>
      {content}
      {type === "BodyColumns" && <PostColumnsControls value={value} onChange={onChange} />}
      {copy ? (
        <>
          {typography}
          <InlineLink id={id} />
          {layout}
        </>
      ) : (
        <>
          {buttonStyle}
          {corners}
          {typography}
          {image && (
            <Disclosure title="Link" summary={String(value.href || "None")} add={!value.href}>
              <TextField
                label="Destination URL"
                value={String(value.href ?? "")}
                placeholder="https://"
                onChange={(href) => onChange({ href })}
              />
            </Disclosure>
          )}
          {layout}
        </>
      )}
      {background}
      {border}
      {copy && corners}
    </fieldset>
  );
}
