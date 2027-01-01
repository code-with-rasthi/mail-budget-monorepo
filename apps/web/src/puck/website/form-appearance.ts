import { paddingValues, type PaddingStyle } from "../shared/padding.ts";
import { bounded, formButtonPadding, safeHex, type FormTheme } from "./builder-model.ts";
import type { ButtonIconName } from "./button-icons.ts";
import type { ButtonHoverStyle, ButtonIconStyle } from "./button-style.ts";
import { SITE_FONTS } from "./site-appearance.ts";

export type FormChipStyle = {
  layout: "wrap" | "grid";
  columns: number;
  iconPlacement: "left" | "top";
  align: "left" | "center";
  iconSize: number;
  iconGap: number;
  gap: number;
  paddingX: number;
  paddingY: number;
  radius: number;
  borderWidth: number;
  background: string;
  color: string;
  borderColor: string;
  selectedBackground: string;
  selectedColor: string;
  selectedBorderColor: string;
};

export type FormStepButtons = {
  backLabel?: string;
  nextLabel?: string;
  backIcon?: ButtonIconName;
  nextIcon?: ButtonIconName;
  finishIcon?: ButtonIconName;
};

export type FormActionStyle = {
  background: string;
  color: string;
  borderColor: string;
  borderWidth: number;
  radius: number;
  paddingX: number;
  paddingY: number;
  fontSize: number;
  fontWeight: number;
  hover?: Partial<ButtonHoverStyle>;
  iconStyle?: Partial<ButtonIconStyle>;
};

export type FormNavigationStyle = {
  layout?: "stacked" | "grouped" | "spread";
  gap?: number;
  back?: Partial<FormActionStyle>;
  primary?: Partial<FormActionStyle>;
  finish?: Partial<FormActionStyle>;
};

export type FormStepProgress = {
  mode: "count" | "segmented" | "hidden";
  placement: "above" | "below";
  width: number;
  thickness: number;
  gap: number;
  current: string;
  completed: string;
  upcoming: string;
};

export const stepHeadingFonts = ["Inherit", ...SITE_FONTS] as const;

export type FormStepTextStyle = {
  font: (typeof stepHeadingFonts)[number];
  size: number;
  weight: number;
  lineHeight: number;
  color: string;
};

export type FormStepHeading = {
  showTitle?: boolean;
  showDescription?: boolean;
  gap?: number;
  title?: Partial<FormStepTextStyle>;
  description?: Partial<FormStepTextStyle>;
};

export type FormAppearance = {
  chipStyle?: Partial<FormChipStyle>;
  stepButtons?: FormStepButtons;
  stepButtonStyle?: FormNavigationStyle;
  stepProgress?: Partial<FormStepProgress>;
  stepHeading?: FormStepHeading;
};

function tintedBackground(color: string, base: string): string {
  const channels = [1, 3, 5].map((offset) => {
    const foreground = parseInt(color.slice(offset, offset + 2), 16);
    const background = parseInt(base.slice(offset, offset + 2), 16);
    return Math.round(foreground * 0.14 + background * 0.86)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

const surface = (value: unknown, fallback: string) =>
  value === "transparent" ? value : safeHex(value, fallback);

export function normalizeFormChips(
  value: Partial<FormChipStyle> | undefined,
  theme: FormTheme,
): FormChipStyle {
  return {
    layout: value?.layout === "grid" ? "grid" : "wrap",
    columns: Math.round(bounded(value?.columns, 3, 1, 6)),
    iconPlacement: value?.iconPlacement === "top" ? "top" : "left",
    align: value?.align === "left" ? "left" : "center",
    iconSize: bounded(value?.iconSize, 16, 8, 48),
    iconGap: bounded(value?.iconGap, 6, 0, 32),
    gap: bounded(value?.gap, 8, 0, 40),
    paddingX: bounded(value?.paddingX, 12, 0, 40),
    paddingY: bounded(value?.paddingY, 6, 0, 40),
    radius: bounded(value?.radius, theme.radius, 0, 99),
    borderWidth: bounded(value?.borderWidth, 1, 0, 8),
    background: surface(value?.background, theme.fieldBackground),
    color: safeHex(value?.color, theme.fieldColor),
    borderColor: safeHex(value?.borderColor, theme.borderColor),
    selectedBackground: surface(
      value?.selectedBackground,
      tintedBackground(theme.focusColor, theme.fieldBackground),
    ),
    selectedColor: safeHex(value?.selectedColor, theme.fieldColor),
    selectedBorderColor: safeHex(value?.selectedBorderColor, theme.focusColor),
  };
}

export function normalizeFormAction(
  value: Partial<FormActionStyle> | undefined,
  theme: FormTheme,
  primary: boolean,
): FormActionStyle & { sides: PaddingStyle } {
  const base = primary ? paddingValues(formButtonPadding(theme)) : { Top: 4, Right: 0, Bottom: 4, Left: 0 };
  const across = (side: "Left" | "Right") => bounded(value?.paddingX, base[side], 0, 64);
  const down = (side: "Top" | "Bottom") => bounded(value?.paddingY, base[side], 0, 48);
  return {
    background: surface(value?.background, primary ? theme.buttonBackground : "transparent"),
    color: safeHex(value?.color, primary ? theme.buttonColor : theme.labelColor),
    borderColor: safeHex(value?.borderColor, primary ? theme.buttonBackground : theme.borderColor),
    borderWidth: bounded(value?.borderWidth, 0, 0, 8),
    radius: bounded(value?.radius, theme.buttonRadius, 0, 99),
    paddingX: across("Right"),
    paddingY: down("Top"),
    sides: {
      paddingTop: down("Top"), paddingRight: across("Right"),
      paddingBottom: down("Bottom"), paddingLeft: across("Left"),
    },
    fontSize: bounded(value?.fontSize, theme.buttonSize, 10, 36),
    fontWeight: bounded(value?.fontWeight, primary ? 600 : 400, 100, 900),
    hover: value?.hover,
    iconStyle: value?.iconStyle,
  };
}

export function normalizeFormNavigation(value: FormNavigationStyle | undefined, theme: FormTheme) {
  const layout: NonNullable<FormNavigationStyle["layout"]> =
    value?.layout === "grouped" || value?.layout === "spread" ? value.layout : "stacked";
  return {
    layout,
    gap: bounded(value?.gap, theme.gap, 0, 64),
    back: normalizeFormAction(value?.back, theme, false),
    primary: normalizeFormAction(value?.primary, theme, true),
    finish: normalizeFormAction({ ...value?.primary, ...value?.finish }, theme, true),
  };
}

export function normalizeFormProgress(
  value: Partial<FormStepProgress> | undefined,
  theme: FormTheme,
): FormStepProgress {
  return {
    mode: value?.mode === "segmented" || value?.mode === "hidden" ? value.mode : "count",
    placement: value?.placement === "below" ? "below" : "above",
    width: bounded(value?.width, 96, 24, 640),
    thickness: bounded(value?.thickness, 3, 1, 18),
    gap: bounded(value?.gap, 4, 0, 24),
    current: safeHex(value?.current, theme.labelColor),
    completed: safeHex(value?.completed, theme.focusColor),
    upcoming: safeHex(value?.upcoming, theme.borderColor),
  };
}

export function normalizeFormStepHeading(value: FormStepHeading | undefined, theme: FormTheme) {
  const text = (
    style: Partial<FormStepTextStyle> | undefined,
    title: boolean,
  ): FormStepTextStyle => ({
    font: stepHeadingFonts.find((font) => font === style?.font) ?? "Inherit",
    size: bounded(style?.size, title ? 32 : 14, 10, 72),
    weight: bounded(style?.weight, title ? 600 : 400, 100, 900),
    lineHeight: bounded(style?.lineHeight, title ? 1.2 : 1.5, 1, 2.5),
    color: safeHex(style?.color, theme.labelColor),
  });
  return {
    showTitle: value?.showTitle === true,
    showDescription: value?.showDescription === true,
    gap: bounded(value?.gap, 8, 0, 40),
    title: text(value?.title, true),
    description: text(value?.description, false),
  };
}
