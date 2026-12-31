export const PADDING_SIDES = ["Top", "Right", "Bottom", "Left"] as const;
export type PaddingSide = (typeof PADDING_SIDES)[number];
export type PaddingUnit = "px" | "%" | "rem";
export type PaddingDevice = "desktop" | "phone";
export type PaddingStyle = {
  padding?: number;
  paddingUnit?: PaddingUnit;
  paddingLinked?: boolean;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  paddingTopMobile?: number;
  paddingRightMobile?: number;
  paddingBottomMobile?: number;
  paddingLeftMobile?: number;
  paddingUnitMobile?: PaddingUnit;
  paddingLinkedMobile?: boolean;
  // Presentation-only clearance for the shared footer's overlapping page edge.
  paddingTopInset?: number;
  paddingTopMobileInset?: number;
  paddingTopOverlap?: { value: number; unit: PaddingUnit };
  paddingTopTabletOverlap?: { value: number; unit: PaddingUnit };
  paddingTopMobileOverlap?: { value: number; unit: PaddingUnit };
};

export function safePaddingUnit(value: unknown): PaddingUnit {
  return value === "%" || value === "rem" ? value : "px";
}

export function paddingLimit(unit: PaddingUnit, email = false) {
  const pixels = email ? 80 : 4000;
  return unit === "%" ? 100 : unit === "rem" ? pixels / 16 : pixels;
}

export function paddingNumber(value: unknown, fallback = 0, max = 4000) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(0, value));
}

export function hasPaddingSides(style: PaddingStyle) {
  return style.paddingUnit !== undefined || PADDING_SIDES.some((side) => style[`padding${side}`] !== undefined);
}

/** Saved padding kept in range. One number saved before the four sides existed stays one number. */
export function savedPadding(style: PaddingStyle, fallback: number) {
  const unit = safePaddingUnit(style.paddingUnit);
  const limit = paddingLimit(unit, true);
  const padding = paddingNumber(style.padding, Math.min(fallback, limit), limit);
  return {
    padding,
    ...(typeof style.paddingLinked === "boolean" ? { paddingLinked: style.paddingLinked } : {}),
    ...(hasPaddingSides(style) ? {
      paddingUnit: unit,
      ...Object.fromEntries(PADDING_SIDES.map((side) => [
        `padding${side}`, paddingNumber(style[`padding${side}`], padding, limit),
      ])) as Record<`padding${PaddingSide}`, number>,
    } : {}),
  };
}

export function hasPhonePadding(style: PaddingStyle, side?: PaddingSide): boolean {
  return side
    ? style[`padding${side}Mobile`] !== undefined ||
        (side === "Top" &&
          (style.paddingTopMobileInset !== undefined ||
            style.paddingTopMobileOverlap !== undefined))
    : PADDING_SIDES.some((item) => style[`padding${item}Mobile`] !== undefined);
}

export function paddingUnit(style: PaddingStyle, device: PaddingDevice = "desktop"): PaddingUnit {
  if (device === "desktop") return safePaddingUnit(style.paddingUnit);
  // Existing phone overrides were authored in pixels, independently of desktop.
  return safePaddingUnit(
    style.paddingUnitMobile ?? (hasPhonePadding(style) ? "px" : style.paddingUnit),
  );
}

export function paddingValues(style: PaddingStyle, device: PaddingDevice = "desktop") {
  const result = {} as Record<PaddingSide, number>;
  for (const side of PADDING_SIDES) {
    const desktop = paddingNumber(style[`padding${side}`], paddingNumber(style.padding));
    result[side] =
      device === "phone" ? paddingNumber(style[`padding${side}Mobile`], desktop) : desktop;
  }
  return result;
}

/** The four sides as one short line, for the summary of a closed settings group. */
export function paddingSummary(style: PaddingStyle) {
  const values = paddingValues(style);
  return PADDING_SIDES.map((side) => values[side]).join(" / ");
}

export function paddingStyles(style: PaddingStyle, device: PaddingDevice = "desktop") {
  const values = paddingValues(style, device);
  const result = {} as Record<`padding${PaddingSide}`, string>;
  for (const side of PADDING_SIDES) {
    const unit =
      device === "phone" && style[`padding${side}Mobile`] !== undefined
        ? paddingUnit(style, "phone")
        : paddingUnit(style);
    const inset =
      side === "Top"
        ? paddingNumber(
            device === "phone"
              ? (style.paddingTopMobileInset ?? style.paddingTopInset)
              : style.paddingTopInset,
          )
        : 0;
    const overlap =
      side === "Top"
        ? device === "phone"
          ? (style.paddingTopMobileOverlap ?? style.paddingTopOverlap)
          : style.paddingTopOverlap
        : undefined;
    const extra = paddingNumber(overlap?.value);
    const extraUnit = safePaddingUnit(overlap?.unit);
    if (unit === "px" && (!extra || extraUnit === "px")) {
      result[`padding${side}`] = `${values[side] + inset + extra}px`;
    } else {
      const terms = [`${values[side]}${unit}`];
      if (inset) terms.push(`${inset}px`);
      if (extra) terms.push(`${extra}${extraUnit}`);
      result[`padding${side}`] = terms.length === 1 ? terms[0] : `calc(${terms.join(" + ")})`;
    }
  }
  return result;
}

export function paddingShorthand(style: PaddingStyle) {
  const values = paddingStyles(style);
  return PADDING_SIDES.map((side) => values[`padding${side}`]).join(" ");
}

export function paddingDeclaration(style: PaddingStyle) {
  return `padding:${paddingShorthand(style)};`;
}

/** Keep a pixel fallback for email clients that ignore percentage or rem padding. */
export function emailPadding(style: PaddingStyle, available: number) {
  if (paddingUnit(style) === "px") return paddingDeclaration(style);
  const fallback = `padding:${PADDING_SIDES.map((side) => `${paddingPixels(style, side, available)}px`).join(" ")};`;
  return fallback + paddingDeclaration(style);
}

/** Resolve lengths for email image/column width attributes; the exported CSS keeps its units. */
export function paddingPixels(style: PaddingStyle, side: PaddingSide, containingWidth: number) {
  const value = paddingValues(style)[side];
  const unit = paddingUnit(style);
  return value * (unit === "%" ? containingWidth / 100 : unit === "rem" ? 16 : 1);
}

export function changePadding(
  style: PaddingStyle,
  side: PaddingSide,
  next: number,
  device: PaddingDevice,
  linked: boolean,
): Partial<PaddingStyle> {
  const patch: Partial<PaddingStyle> =
    device === "phone"
      ? {
          paddingUnitMobile: paddingUnit(style, device),
          paddingLinkedMobile: linked,
        }
      : { paddingLinked: linked, ...(linked ? { padding: next } : {}) };
  for (const item of linked ? PADDING_SIDES : [side]) {
    if (device === "phone") patch[`padding${item}Mobile`] = next;
    else patch[`padding${item}`] = next;
  }
  return patch;
}

export function changePaddingUnit(
  style: PaddingStyle,
  unit: PaddingUnit,
  device: PaddingDevice,
  email = false,
) {
  const values = paddingValues(style, device);
  const max = paddingLimit(unit, email);
  if (device === "desktop")
    return {
      paddingUnit: unit,
      padding: Math.min(max, paddingNumber(style.padding)),
      ...Object.fromEntries(
        PADDING_SIDES.map((side) => [`padding${side}`, Math.min(max, values[side])]),
      ),
    } as Partial<PaddingStyle>;
  return {
    paddingUnitMobile: unit,
    ...Object.fromEntries(
      PADDING_SIDES.map((side) => [`padding${side}Mobile`, Math.min(max, values[side])]),
    ),
  } as Partial<PaddingStyle>;
}

export function resetPhonePadding(): Partial<PaddingStyle> {
  return {
    paddingUnitMobile: undefined,
    paddingLinkedMobile: undefined,
    paddingTopMobile: undefined,
    paddingRightMobile: undefined,
    paddingBottomMobile: undefined,
    paddingLeftMobile: undefined,
  };
}
