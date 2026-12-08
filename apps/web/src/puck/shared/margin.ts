import {
  PADDING_SIDES,
  paddingLimit,
  safePaddingUnit,
  type PaddingDevice,
  type PaddingSide,
  type PaddingUnit,
} from "./padding.ts";

export type MarginStyle = {
  marginTop?: number;
  marginRight?: number;
  marginBottom?: number;
  marginLeft?: number;
  marginUnit?: PaddingUnit;
  marginLinked?: boolean;
  marginTopMobile?: number;
  marginRightMobile?: number;
  marginBottomMobile?: number;
  marginLeftMobile?: number;
  marginUnitMobile?: PaddingUnit;
  marginLinkedMobile?: boolean;
};
type AlignedMarginStyle = MarginStyle & {
  align?: string;
  contentWidth?: boolean;
  outerGutter?: boolean;
};

export function marginNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(-4000, Math.min(4000, value))
    : fallback;
}

export function hasPhoneMargin(style: MarginStyle, side?: PaddingSide): boolean {
  return side
    ? style[`margin${side}Mobile`] !== undefined
    : PADDING_SIDES.some((item) => style[`margin${item}Mobile`] !== undefined);
}

export function marginUnit(style: MarginStyle, device: PaddingDevice = "desktop"): PaddingUnit {
  if (device === "desktop") return safePaddingUnit(style.marginUnit);
  return safePaddingUnit(
    style.marginUnitMobile ?? (hasPhoneMargin(style) ? "px" : style.marginUnit),
  );
}

export function marginValues(style: MarginStyle, device: PaddingDevice = "desktop") {
  const result = {} as Record<PaddingSide, number>;
  for (const side of PADDING_SIDES) {
    const desktop = marginNumber(style[`margin${side}`]);
    result[side] =
      device === "phone" ? marginNumber(style[`margin${side}Mobile`], desktop) : desktop;
  }
  return result;
}

export function marginStyles(style: AlignedMarginStyle, device: PaddingDevice = "desktop") {
  const values = marginValues(style, device);
  const result = {} as Record<`margin${PaddingSide}`, string>;
  for (const side of PADDING_SIDES) {
    const phoneOverride = device === "phone" && hasPhoneMargin(style, side);
    const unit = phoneOverride ? marginUnit(style, "phone") : marginUnit(style);
    const automatic =
      !phoneOverride &&
      style[`margin${side}`] === undefined &&
      ((side === "Left" &&
        (style.contentWidth ||
          style.outerGutter ||
          style.align === "right" ||
          style.align === "center")) ||
        (side === "Right" &&
          (style.contentWidth ||
            style.outerGutter ||
            style.align === "left" ||
            style.align === "center")));
    result[`margin${side}`] = automatic ? "auto" : `${values[side]}${unit}`;
  }
  return result;
}

export function changeMargin(
  style: MarginStyle,
  side: PaddingSide,
  next: number,
  device: PaddingDevice,
  linked: boolean,
): Partial<MarginStyle> {
  const patch: Partial<MarginStyle> =
    device === "phone"
      ? { marginUnitMobile: marginUnit(style, device), marginLinkedMobile: linked }
      : { marginLinked: linked };
  for (const item of linked ? PADDING_SIDES : [side]) {
    if (device === "phone") patch[`margin${item}Mobile`] = next;
    else patch[`margin${item}`] = next;
  }
  return patch;
}

export function changeMarginUnit(
  style: AlignedMarginStyle,
  unit: PaddingUnit,
  device: PaddingDevice,
): Partial<MarginStyle> {
  const values = marginValues(style, device);
  const rendered = marginStyles(style, device);
  const max = paddingLimit(unit);
  const patch: Partial<MarginStyle> =
    device === "phone" ? { marginUnitMobile: unit } : { marginUnit: unit };
  for (const side of PADDING_SIDES) {
    // Leave automatic horizontal margins unset so switching units retains centering.
    if (rendered[`margin${side}`] === "auto") continue;
    const next = Math.max(-max, Math.min(max, values[side]));
    if (device === "phone") patch[`margin${side}Mobile`] = next;
    else patch[`margin${side}`] = next;
  }
  return patch;
}

export function resetPhoneMargin(): Partial<MarginStyle> {
  return {
    marginTopMobile: undefined,
    marginRightMobile: undefined,
    marginBottomMobile: undefined,
    marginLeftMobile: undefined,
    marginUnitMobile: undefined,
    marginLinkedMobile: undefined,
  };
}

export type MarginOverlap = number | { value: number; unit: PaddingUnit };
export function marginTopOverlap(style: MarginStyle, device: PaddingDevice): MarginOverlap {
  const value = marginValues(style, device).Top;
  if (value >= 0) return 0;
  const unit =
    device === "phone" && hasPhoneMargin(style, "Top")
      ? marginUnit(style, "phone")
      : marginUnit(style);
  return unit === "px" ? -value : { value: -value, unit };
}

export function overlapLength(inset: MarginOverlap, extra = 0) {
  if (typeof inset === "number") return `${inset > 0 ? inset + extra : 0}px`;
  return extra ? `calc(${inset.value}${inset.unit} + ${extra}px)` : `${inset.value}${inset.unit}`;
}
