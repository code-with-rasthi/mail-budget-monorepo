"use client";

import {
  ButtonHoverControl,
  ButtonIconPicker,
  ButtonIconStyleControl,
} from "@/components/editor/button-controls";
import { ColorField, Numeric, SelectField } from "@/components/editor/style-inspector";
import { ColorMenuField } from "@/components/editor/color-picker";
import { FontField } from "@/components/editor/font-picker";
import { type ReactNode } from "react";
import shell from "@/components/editor/editor-shell.module.css";
import type { FormTheme } from "./builder-model";
import {
  normalizeFormChips,
  normalizeFormNavigation,
  normalizeFormProgress,
  normalizeFormStepHeading,
  stepHeadingFonts,
  type FormActionStyle,
  type FormChipStyle,
  type FormNavigationStyle,
  type FormStepButtons,
  type FormStepHeading,
  type FormStepTextStyle,
  type FormStepProgress,
} from "./form-appearance";
import styles from "./builder-widgets.module.css";
import editor from "./form-editor.module.css";

type StyleControl<T> = {
  value?: Partial<T>;
  onChange: (value: Partial<T>) => void;
  theme: FormTheme;
};

function SurfaceField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <>
      <label className={styles.transparent}>
        <input
          type="checkbox"
          checked={value === "transparent"}
          onChange={(event) => onChange(event.target.checked ? "transparent" : "#FFFFFF")}
        />
        Transparent {label.toLowerCase()}
      </label>
      {value !== "transparent" && <ColorField label={label} value={value} onChange={onChange} />}
    </>
  );
}

const chipSizes = [
  ["gap", "Chip gap", 0, 40],
  ["paddingX", "Horizontal padding", 0, 40],
  ["paddingY", "Vertical padding", 0, 40],
  ["radius", "Corner radius", 0, 99],
  ["borderWidth", "Border width", 0, 8],
  ["iconSize", "Icon size", 8, 48],
  ["iconGap", "Icon spacing", 0, 32],
] as const;

export function FormChipControls({ value, onChange, theme }: StyleControl<FormChipStyle>) {
  const style = normalizeFormChips(value, theme);
  return (
    <div className={styles.formControls}>
      <SelectField
        label="Chip layout"
        options={["Wrap", "Equal-width grid"]}
        value={style.layout === "wrap" ? "Wrap" : "Equal-width grid"}
        onChange={(layout) => onChange({ ...value, layout: layout === "Wrap" ? "wrap" : "grid" })}
      />
      {style.layout === "grid" && (
        <Numeric
          label="Chip columns"
          value={style.columns}
          min={1}
          max={6}
          onChange={(columns) => onChange({ ...value, columns })}
        />
      )}
      <SelectField
        label="Chip icon placement"
        options={["Left", "Top"]}
        value={style.iconPlacement === "left" ? "Left" : "Top"}
        onChange={(position) =>
          onChange({ ...value, iconPlacement: position === "Left" ? "left" : "top" })
        }
      />
      <SelectField
        label="Chip content alignment"
        options={["Left", "Center"]}
        value={style.align === "left" ? "Left" : "Center"}
        onChange={(align) => onChange({ ...value, align: align === "Left" ? "left" : "center" })}
      />
      {chipSizes.map(([key, label, min, max]) => (
        <Numeric
          key={key}
          label={label}
          min={min}
          max={max}
          unit="px"
          value={style[key]}
          onChange={(size) => onChange({ ...value, [key]: size })}
        />
      ))}
      <details open>
        <summary>Default chips</summary>
        <SurfaceField
          label="Chip background"
          value={value?.background ?? style.background}
          onChange={(background) => onChange({ ...value, background })}
        />
        <ColorField
          label="Chip text"
          value={value?.color ?? style.color}
          onChange={(color) => onChange({ ...value, color })}
        />
        <ColorField
          label="Chip border"
          value={value?.borderColor ?? style.borderColor}
          onChange={(borderColor) => onChange({ ...value, borderColor })}
        />
      </details>
      <details>
        <summary>Selected chips</summary>
        <SurfaceField
          label="Selected background"
          value={value?.selectedBackground ?? style.selectedBackground}
          onChange={(selectedBackground) => onChange({ ...value, selectedBackground })}
        />
        <ColorField
          label="Selected text"
          value={value?.selectedColor ?? style.selectedColor}
          onChange={(selectedColor) => onChange({ ...value, selectedColor })}
        />
        <ColorField
          label="Selected border"
          value={value?.selectedBorderColor ?? style.selectedBorderColor}
          onChange={(selectedBorderColor) => onChange({ ...value, selectedBorderColor })}
        />
      </details>
    </div>
  );
}

const actionSizes = [
  ["borderWidth", "Border width", 0, 8],
  ["radius", "Corner radius", 0, 99],
  ["paddingX", "Horizontal padding", 0, 64],
  ["paddingY", "Vertical padding", 0, 48],
  ["fontSize", "Text size", 10, 36],
  ["fontWeight", "Text weight", 100, 900],
] as const;

function FormActionControls({
  label,
  value,
  style,
  onChange,
  children,
}: {
  label: string;
  value?: Partial<FormActionStyle>;
  style: FormActionStyle;
  onChange: (value: Partial<FormActionStyle>) => void;
  children: ReactNode;
}) {
  return (
    <details>
      <summary>{label}</summary>
      {children}
      <ColorMenuField
        label="Color"
        value={value?.background ?? style.background}
        onChange={(background) => onChange({ ...value, background })}
        allowTransparent
      />
      <ColorField
        label="Button text colour"
        value={value?.color ?? style.color}
        onChange={(color) => onChange({ ...value, color })}
      />
      <ColorField
        label="Button border colour"
        value={value?.borderColor ?? style.borderColor}
        onChange={(borderColor) => onChange({ ...value, borderColor })}
      />
      <details>
        <summary>Size and typography</summary>
        {actionSizes.map(([key, label, min, max]) => <Numeric key={key} label={label} min={min} max={max}
          value={style[key]} step={key === "fontWeight" ? 100 : 1} unit={key === "fontWeight" ? undefined : "px"}
          onChange={(size) => onChange({ ...value, [key]: size })} />)}
      </details>
      <details>
        <summary>Button icon styling</summary>
        <ButtonIconStyleControl
          value={value?.iconStyle}
          onChange={(iconStyle) => onChange({ ...value, iconStyle })}
        />
      </details>
      <details>
        <summary>When the mouse is over it</summary>
        <ButtonHoverControl
          value={value?.hover ?? style.hover}
          onChange={(hover) => onChange({ ...value, hover })}
        />
      </details>
    </details>
  );
}

const navigationLayouts = {
  stacked: "Stacked",
  grouped: "Side by side",
  spread: "Opposite sides",
} as const;

export function FormNavigationControls({
  value,
  onChange,
  theme,
  buttons,
  onButtonsChange,
  finishText,
  onFinishText,
}: StyleControl<FormNavigationStyle> & {
  buttons?: FormStepButtons;
  onButtonsChange: (value: FormStepButtons) => void;
  finishText: string;
  onFinishText: (value: string) => void;
}) {
  const style = normalizeFormNavigation(value, theme);
  const actions = [
    { section: "Back", style: "back", text: buttons?.backLabel ?? "", placeholder: "Back", icon: "backIcon",
      setText: (backLabel: string) => onButtonsChange({ ...buttons, backLabel }) },
    { section: "Continue", style: "primary", text: buttons?.nextLabel ?? "", placeholder: "Continue", icon: "nextIcon",
      setText: (nextLabel: string) => onButtonsChange({ ...buttons, nextLabel }) },
    { section: "Finish", style: "finish", text: finishText, placeholder: "Send request", icon: "finishIcon", setText: onFinishText },
  ] as const;
  return (
    <div className={styles.formControls}>
      <SelectField
        label="Button layout"
        options={Object.values(navigationLayouts)}
        value={navigationLayouts[style.layout]}
        onChange={(label) => {
          const layout =
            label === "Opposite sides"
              ? "spread"
              : label === "Side by side"
                ? "grouped"
                : "stacked";
          onChange({ ...value, layout });
        }}
      />
      <Numeric
        label="Button gap"
        min={0}
        max={64}
        unit="px"
        value={style.gap}
        onChange={(gap) => onChange({ ...value, gap })}
      />
      {actions.map((action) => <FormActionControls key={action.style} label={`${action.section} button`}
        value={value?.[action.style]} style={style[action.style]}
        onChange={(next) => onChange({ ...value, [action.style]: next })}>
        <label className={`${shell.fieldRow} ${editor.textRow}`}>
          <span>Text</span>
          <input aria-label={`${action.section} button text`} value={action.text} placeholder={action.placeholder}
            maxLength={120} onChange={(event) => action.setText(event.target.value)} />
        </label>
        <ButtonIconPicker compact label={`${action.section} icon`} value={buttons?.[action.icon]}
          onChange={(icon) => onButtonsChange({ ...buttons, [action.icon]: icon })} />
      </FormActionControls>)}
    </div>
  );
}

const progressModes = { count: "Step count", segmented: "Segmented", hidden: "Hidden" } as const;

function StepTypographyControls({
  value,
  style,
  onChange,
}: {
  value?: Partial<FormStepTextStyle>;
  style: FormStepTextStyle;
  onChange: (value: Partial<FormStepTextStyle>) => void;
}) {
  return (
    <>
      <FontField
        label="Font"
        value={style.font}
        fonts={stepHeadingFonts.filter((font) => font !== "Inherit")}
        defaultOption={{ value: "Inherit", label: "Inherit" }}
        onChange={(font) =>
          onChange({ ...value, font: stepHeadingFonts.find((item) => item === font) })
        }
      />
      <Numeric
        label="Font size"
        value={style.size}
        min={10}
        max={72}
        unit="px"
        onChange={(size) => onChange({ ...value, size })}
      />
      <Numeric
        label="Weight"
        value={style.weight}
        min={100}
        max={900}
        step={100}
        onChange={(weight) => onChange({ ...value, weight })}
      />
      <Numeric
        label="Line height"
        value={style.lineHeight}
        min={1}
        max={2.5}
        step={0.05}
        onChange={(lineHeight) => onChange({ ...value, lineHeight })}
      />
      <ColorField
        label="Text colour"
        value={value?.color ?? style.color}
        onChange={(color) => onChange({ ...value, color })}
      />
    </>
  );
}

export function FormStepHeadingControls({ value, theme, onChange }: StyleControl<FormStepHeading>) {
  const heading = normalizeFormStepHeading(value, theme);
  return (
    <div className={styles.formControls}>
      <label className={styles.transparent}>
        <input
          type="checkbox"
          checked={heading.showTitle}
          onChange={(event) => onChange({ ...value, showTitle: event.target.checked })}
        />
        Show step name as title
      </label>
      <label className={styles.transparent}>
        <input
          type="checkbox"
          checked={heading.showDescription}
          onChange={(event) => onChange({ ...value, showDescription: event.target.checked })}
        />
        Show step description
      </label>
      {heading.showTitle && heading.showDescription && (
        <Numeric
          label="Title and description gap"
          value={heading.gap}
          min={0}
          max={40}
          unit="px"
          onChange={(gap) => onChange({ ...value, gap })}
        />
      )}
      {heading.showTitle && (
        <details>
          <summary>Title typography</summary>
          <StepTypographyControls
            value={value?.title}
            style={heading.title}
            onChange={(title) => onChange({ ...value, title })}
          />
        </details>
      )}
      {heading.showDescription && (
        <details>
          <summary>Description typography</summary>
          <StepTypographyControls
            value={value?.description}
            style={heading.description}
            onChange={(description) => onChange({ ...value, description })}
          />
        </details>
      )}
    </div>
  );
}

const segmentSizes = [
  ["width", "Progress width", 24, 640],
  ["thickness", "Segment thickness", 1, 18],
  ["gap", "Segment gap", 0, 24],
] as const;

export function FormProgressControls({ value, onChange, theme }: StyleControl<FormStepProgress>) {
  const style = normalizeFormProgress(value, theme);
  return (
    <div className={styles.formControls}>
      <SelectField
        label="Progress display"
        value={progressModes[style.mode]}
        options={Object.values(progressModes)}
        onChange={(mode) =>
          onChange({
            ...value,
            mode: mode === "Segmented" ? "segmented" : mode === "Hidden" ? "hidden" : "count",
          })
        }
      />
      {style.mode !== "hidden" && (
        <SelectField
          label="Progress position"
          value={style.placement === "above" ? "Above fields" : "Below buttons"}
          options={["Above fields", "Below buttons"]}
          onChange={(position) =>
            onChange({ ...value, placement: position === "Above fields" ? "above" : "below" })
          }
        />
      )}
      {style.mode === "segmented" && (
        <>
          {segmentSizes.map(([key, label, min, max]) => (
            <Numeric
              key={key}
              label={label}
              min={min}
              max={max}
              unit="px"
              value={style[key]}
              onChange={(size) => onChange({ ...value, [key]: size })}
            />
          ))}
          {(["current", "completed", "upcoming"] as const).map((key) => (
            <ColorField
              key={key}
              label={`${key[0].toUpperCase()}${key.slice(1)} step colour`}
              value={value?.[key] ?? style[key]}
              onChange={(color) => onChange({ ...value, [key]: color })}
            />
          ))}
        </>
      )}
    </div>
  );
}
