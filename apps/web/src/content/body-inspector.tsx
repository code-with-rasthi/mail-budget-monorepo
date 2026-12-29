"use client";
import type { BodyProps, BodyStyle } from "./model";
import { BODY_FONTS, bodyHeadingLevel } from "./model";
import { HEADING_LEVEL_OPTIONS } from "../puck/shared/heading-levels";
import { bodyButtonColors, decodeEntities, escapeContent, normalizedBodyDividerStyle, normalizedBodyStyle } from "./render";
import { emailStyle } from "../puck/newsletter/render";
import { PaddingControl } from "../components/editor/padding-control";
import { bodyConfig } from "./config";
import { useEmailAppearance } from "../puck/newsletter/email-appearance-context";
import { emailFontRole } from "../puck/newsletter/email-appearance";
import {
  ColorField,
  Disclosure,
  DividerLabelControls,
  DividerLineControls,
  Numeric,
  RangeField,
  SegmentedField,
  SelectField,
  TextField,
} from "../components/editor/style-inspector";
import { InlineLink, InlineLook } from "../components/editor/inline-inspector";
import { FontField } from "../components/editor/font-picker";
import { LinkField } from "../components/editor/link-picker";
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
  const divider = type === "BodyDivider";
  const style = divider ? normalizedBodyDividerStyle(savedStyle) : normalizedBodyStyle(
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
  const isButton = type === "BodyButton";
  const id = String(value.id ?? "");
  const alignment = allowed.has("align") && (
    <SegmentedField
      label="Alignment"
      value={style.align}
      options={[
        { value: "left", label: "Left", icon: "align-left" },
        { value: "center", label: "Center", icon: "align-center" },
        { value: "right", label: "Right", icon: "align-right" },
      ]}
      onChange={(align) => change({ align: align as BodyStyle["align"] })}
    />
  );
  const layerName = (
    <TextField label="Layer name" value={String(value.name ?? "")} onChange={(name) => onChange({ name })} />
  );
  const content = (
    <Disclosure
      title={isButton ? "Button" : type === "BodyVideo" ? "Video" : "Content"}
      initialOpen={!copy}
      summary={String(value.name ?? "")}
    >
      {layerName}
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
          <LinkField label="Goes to" disabled={disabled}
            value={{ href: String(value.href ?? "") }} onSave={({ href }) => onChange({ href })} />
        </>
      )}
    </Disclosure>
  );
  const layout = (
    <Disclosure
      title="Layout"
      summary={style.padding + " px padding"}
      initialOpen={!copy && !isButton}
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
      initialOpen={!isButton && !divider}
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
        <FontField
          label="Font family"
          fonts={BODY_FONTS}
          defaultOption={appearance ? { value: fontLabel, label: fontLabel } : undefined}
          value={style.font ?? (appearance ? fontLabel : "Arial")}
          onChange={(font) => change({ font: BODY_FONTS.find((family) => family === font) })}
        />
      )}
      {allowed.has("fontWeight") && (
        <SelectField
          label="Font weight"
          options={["Regular", "Bold"]}
          value={style.fontWeight === 700 || (style.fontWeight === undefined && !divider) ? "Bold" : "Regular"}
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
  const border = !divider && allowed.has("borderWidth") && (
    <Disclosure
      title="Border"
      summary={style.borderWidth ? style.borderWidth + " px" : "None"}
      add={!style.borderWidth}
    >
      <Numeric
        label="Border width"
        value={style.borderWidth ?? 0}
        min={0}
        max={8}
        unit="px"
        onChange={(borderWidth) => change({ borderWidth })}
      />
      {!!style.borderWidth && (
        <ColorField
          label="Border color"
          value={savedStyle?.borderColor ?? "#E4D8D4"}
          onChange={(borderColor) => change({ borderColor, borderWidth: style.borderWidth ?? 1 })}
        />
      )}
    </Disclosure>
  );
  const corners = allowed.has("radius") && (
    <Disclosure
      title="Corners"
      summary={style.radius + " px"}
      initialOpen={isButton}
    >
      <RangeField
        label="Corners"
        value={style.radius}
        min={0}
        max={40}
        unit="px"
        onChange={(radius) => change({ radius })}
      />
    </Disclosure>
  );

  if (divider) {
    return (
      <fieldset className={styles.bodyInspectorFields} disabled={disabled}>
        <DividerLineControls value={style} onChange={change} maxThickness={8} />
        <Disclosure title="Space inside" initialOpen>
          <PaddingControl value={emailStyle(style)} email onChange={change} />
        </Disclosure>
        <DividerLabelControls value={String(value.label ?? "")} onChange={(label) => onChange({ label })} />
        {typography}
        {background}
        <Disclosure title="Content" summary={String(value.name ?? "")}>
          {layerName}
        </Disclosure>
      </fieldset>
    );
  }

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
          {layout}
        </>
      )}
      {background}
      {border}
      {copy && corners}
    </fieldset>
  );
}
