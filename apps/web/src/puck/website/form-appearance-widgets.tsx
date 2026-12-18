import type { CSSProperties } from "react";
import { ButtonContent, ButtonIconGlyph } from "./button-icon";
import type { ButtonIconName } from "./button-icons";
import { buttonHoverPresentation } from "./button-style";
import type { FormChoice } from "./builder-model";
import type {
  FormActionStyle,
  FormChipStyle,
  FormStepProgress,
  FormStepTextStyle,
  normalizeFormStepHeading,
} from "./form-appearance";
import styles from "./builder-widgets.module.css";
import buttonStyles from "./website-blocks.module.css";

export function FormChips({
  choices = [],
  selected,
  onChange,
  style,
  name,
  labelId,
  describedBy,
  invalid,
  disabled,
}: {
  choices?: FormChoice[];
  selected: string[];
  onChange: (value: string[]) => void;
  style: FormChipStyle;
  name: string;
  labelId: string;
  describedBy?: string;
  invalid: boolean;
  disabled: boolean;
}) {
  const variables = {
    "--chip-columns": style.columns,
    "--chip-mobile-columns": Math.min(2, style.columns),
    "--chip-gap": `${style.gap}px`,
    "--chip-icon-gap": `${style.iconGap}px`,
    "--chip-icon-size": `${style.iconSize}px`,
    "--chip-padding-x": `${style.paddingX}px`,
    "--chip-padding-y": `${style.paddingY}px`,
    "--chip-radius": `${style.radius}px`,
    "--chip-border-width": `${style.borderWidth}px`,
    "--chip-background": style.background,
    "--chip-text": style.color,
    "--chip-border": style.borderColor,
    "--chip-selected-background": style.selectedBackground,
    "--chip-selected-text": style.selectedColor,
    "--chip-selected-border": style.selectedBorderColor,
  } as CSSProperties;
  return (
    <div
      className={styles.chips}
      role="group"
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      data-chip-layout={style.layout}
      data-icon-placement={style.iconPlacement}
      data-chip-align={style.align}
      style={variables}
    >
      {choices
        .filter((choice) => choice.label.trim())
        .map((choice) => {
          const pressed = selected.includes(choice.id);
          return (
            <button
              key={choice.id}
              className={styles.chip}
              type="button"
              name={name}
              disabled={disabled}
              aria-pressed={pressed}
              data-invalid={invalid}
              aria-describedby={describedBy}
              onClick={() =>
                onChange(
                  pressed ? selected.filter((id) => id !== choice.id) : [...selected, choice.id],
                )
              }
            >
              <ButtonIconGlyph name={choice.icon} className={styles.chipIcon} />
              <span>{choice.label}</span>
            </button>
          );
        })}
    </div>
  );
}

const stepFonts: Record<FormStepTextStyle["font"], string> = {
  Inherit: "inherit",
  Geist: "var(--font-geist-sans), Arial, sans-serif",
  Arial: "Arial, sans-serif",
  Georgia: "Georgia, serif",
};

function stepTypography(style: FormStepTextStyle): CSSProperties {
  return {
    fontFamily: stepFonts[style.font],
    fontSize: style.size,
    fontWeight: style.weight,
    lineHeight: style.lineHeight,
    color: style.color,
  };
}

export function FormStepIntro({
  id,
  title,
  description,
  style,
}: {
  id: string;
  title?: string;
  description?: string;
  style: ReturnType<typeof normalizeFormStepHeading>;
}) {
  if (!title && !description) return null;
  return (
    <div className={styles.stepIntro} style={{ gap: style.gap }}>
      {title && (
        <h2 id={`${id}-title`} style={stepTypography(style.title)}>
          {title}
        </h2>
      )}
      {description && (
        <p id={`${id}-description`} style={stepTypography(style.description)}>
          {description}
        </p>
      )}
    </div>
  );
}

export function FormStepButton({
  primary,
  disabled,
  label,
  icon,
  style,
  inheritHover,
  onClick,
}: {
  primary?: boolean;
  disabled: boolean;
  label: string;
  icon?: ButtonIconName;
  style: FormActionStyle;
  inheritHover?: boolean;
  onClick?: () => void;
}) {
  const hover = buttonHoverPresentation(style.hover);
  const variables = {
    "--step-button-background": style.background,
    "--step-button-text": style.color,
    "--step-button-border": style.borderColor,
    "--step-button-border-width": `${style.borderWidth}px`,
    "--step-button-radius": `${style.radius}px`,
    "--step-button-padding-x": `${style.paddingX}px`,
    "--step-button-padding-y": `${style.paddingY}px`,
    "--step-button-size": `${style.fontSize}px`,
    "--step-button-weight": style.fontWeight,
    ...hover.variables,
  } as CSSProperties;
  return (
    <button
      className={`${styles.flowButton} ${buttonStyles.buttonInteraction}`}
      type={primary ? "submit" : "button"}
      disabled={disabled}
      onClick={onClick}
      data-primary={primary || undefined}
      data-inherit-hover={inheritHover || undefined}
      style={variables}
      {...hover.attributes}
    >
      <ButtonContent label={label} icon={icon} iconStyle={style.iconStyle} />
    </button>
  );
}

export function FormProgressIndicator({
  step,
  count,
  style,
}: {
  step: number;
  count: number;
  style: FormStepProgress;
}) {
  if (count < 2 || style.mode === "hidden") return null;
  const label = `Step ${step + 1} of ${count}`;
  if (style.mode === "count") return <p className={styles.progressCount}>{label}</p>;
  const variables = {
    "--step-progress-width": `${style.width}px`,
    "--step-progress-height": `${style.thickness}px`,
    "--step-progress-gap": `${style.gap}px`,
    "--step-progress-count": count,
    "--step-progress-current": style.current,
    "--step-progress-completed": style.completed,
    "--step-progress-upcoming": style.upcoming,
  } as CSSProperties;
  return (
    <div className={styles.progressSegments} role="img" aria-label={label} style={variables}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          data-state={index < step ? "completed" : index === step ? "current" : "upcoming"}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}
