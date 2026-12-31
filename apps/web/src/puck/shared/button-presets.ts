import type { BlockStyle } from "../../components/editor/mock-data.ts";
import { borderWidths } from "./border.ts";

/** How a new button starts on a website, in an email layout and in an article. */
export const NEW_BUTTON = {
  background: "#2370D5", color: "#FFFFFF",
  weight: "Medium", fontSize: 14, lineHeight: 1.2, padding: 12, widthMode: "Hug",
} as const;
/** Emails stop at 40, which rounds a button just as fully. */
export const NEW_EMAIL_BUTTON = { ...NEW_BUTTON, radius: 40 } as const;

export const BUTTON_VARIANTS = ["Filled", "Outline", "Text"] as const;
type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

export function buttonVariant(style: BlockStyle): ButtonVariant {
  if (
    style.backgroundOpacity !== 0 &&
    (style.background !== "transparent" ||
      style.backgroundType === "gradient" ||
      style.backgroundType === "image")
  )
    return "Filled";
  return Object.values(borderWidths(style)).some(Boolean) ? "Outline" : "Text";
}

export function buttonVariantPatch(style: BlockStyle, variant: ButtonVariant): Partial<BlockStyle> {
  if (buttonVariant(style) === variant) return {};
  const paint =
    buttonVariant(style) === "Filled"
      ? style.background
      : buttonVariant(style) === "Outline"
        ? style.borderColor
        : style.color;
  const borderWidth = variant === "Outline" ? 2 : 0;
  return {
    backgroundType: "solid",
    backgroundOpacity: 100,
    background: variant === "Filled" ? paint : "transparent",
    color:
      variant === "Filled"
        ? paint.toUpperCase().startsWith("#FFFFFF")
          ? "#102B50"
          : "#FFFFFF"
        : paint,
    borderColor: paint,
    borderWidth,
    borderTopWidth: borderWidth,
    borderRightWidth: borderWidth,
    borderBottomWidth: borderWidth,
    borderLeftWidth: borderWidth,
  };
}

export const BUTTON_SIZES = {
  S: { padding: 8, fontSize: 12 },
  M: { padding: 12, fontSize: 14 },
  L: { padding: 16, fontSize: 16 },
} as const;
export type ButtonSize = keyof typeof BUTTON_SIZES;

export function buttonSizePatch(size: ButtonSize): Partial<BlockStyle> {
  const { padding, fontSize } = BUTTON_SIZES[size];
  return {
    fontSize,
    fontUnit: "Px",
    padding,
    paddingUnit: "px",
    paddingTop: padding,
    paddingRight: padding,
    paddingBottom: padding,
    paddingLeft: padding,
  };
}
