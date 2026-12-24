import { BORDER_WIDTH_FIELDS } from "./border.ts";

/** Website-only overrides. Desktop remains the original style object for old drafts/email. */
export type WebsiteDevice = "desktop" | "tablet" | "mobile";
export const WEBSITE_DEVICES = ["desktop", "tablet", "mobile"] as const;
export const WEBSITE_WIDTHS: Record<WebsiteDevice, number> = {
  desktop: 1200,
  tablet: 768,
  mobile: 375,
};
export type StyleValue = string | number | boolean;
export type ResponsiveStyle = {
  styleVersion?: 1 | 2;
  responsive?: {
    desktop?: Record<string, StyleValue>;
    tablet?: Record<string, StyleValue>;
    mobile?: Record<string, StyleValue>;
  };
  hideDesktop?: boolean;
  hideTablet?: boolean;
  hideMobile?: boolean;
  cssClass?: string;
};
export const RESPONSIVE_GROUPS = {
  Size: ["width", "widthMode", "height", "heightMode", "maxWidth", "minHeight", "clip"],
  Layout: [
    "direction",
    "gap",
    "columns",
    "columnSpan",
    "rowSpan",
    "contentAlign",
    "alignItems",
    "justifyItems",
    "justifyContent",
    "verticalAlign",
    "align",
  ],
  Padding: [
    "padding",
    "paddingUnit",
    "paddingLinked",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
  ],
  Margin: ["marginUnit", "marginLinked", "marginTop", "marginRight", "marginBottom", "marginLeft"],
  "Website layout": ["contentWidth", "outerGutter"],
  Position: ["position", "top", "right", "bottom", "left", "zIndex"],
  Surface: ["blur", "radiusTopLeft", "radiusTopRight", "radiusBottomLeft", "radiusBottomRight"],
  Typography: [
    "font",
    "useSiteFont",
    "weight",
    "color",
    "textGradient",
    "textGradientStart",
    "textGradientEnd",
    "fontSize",
    "fontUnit",
    "letterSpacing",
    "lineHeight",
    "align",
    "fluidText",
    "minFontSize",
  ],
  Image: ["fit"],
  Line: ["dividerStyle", "dividerWidth", "dividerThickness", "dividerColor"],
  Effects: ["opacity", "shadow"],
  Overlays: ["overlay", "overlayOpacity"],
  Background: [
    "background",
    "backgroundType",
    "backgroundOpacity",
    "gradientTo",
    "gradientAngle",
    "backgroundImage",
    "backgroundSize",
    "backgroundPosition",
    "backgroundRepeat",
    "borderColor",
    "borderWidth",
    ...BORDER_WIDTH_FIELDS.map(([, key]) => key),
    "radius",
  ],
} as const;
export type ResponsiveGroup = keyof typeof RESPONSIVE_GROUPS;
const allowed = new Set<string>(Object.values(RESPONSIVE_GROUPS).flat());
const record = (style: object) => style as Record<string, unknown>;
const defined = (object: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined));

/** Read legacy phone settings without migrating/mutating the stored document. */
export function legacyMobile(style: object): Record<string, StyleValue> {
  const source = record(style),
    result: Record<string, StyleValue> = {};
  for (const key of allowed) {
    const old = source[`${key}Mobile`];
    if (typeof old === "string" || typeof old === "number" || typeof old === "boolean")
      result[key] = old;
  }
  if (source.widthModeMobile) {
    result.maxWidth = Number(source.maxWidthMobile ?? 0);
    if (source.widthModeMobile === "Fixed") result.width = Number(source.widthMobile ?? 320);
  }
  if (source.backgroundMobileMode === "none") result.backgroundImage = "";
  if (source.backgroundMobileMode === "custom")
    result.backgroundImage = String(source.backgroundImageMobile ?? "");
  for (const kind of ["padding", "margin"]) {
    if (
      ["Top", "Right", "Bottom", "Left"].some(
        (side) => source[`${kind}${side}Mobile`] !== undefined,
      )
    )
      result[`${kind}Unit`] = String(source[`${kind}UnitMobile`] ?? "px");
  }
  return result;
}
export function deviceOverrides(
  style: ResponsiveStyle,
  device: WebsiteDevice,
): Record<string, StyleValue> {
  const root = record(style);
  return device === "desktop"
    ? {}
    : {
        ...(device === "tablet" && root.columnsTablet !== undefined
          ? { columns: root.columnsTablet as number }
          : {}),
        ...(device === "mobile" ? legacyMobile(style) : {}),
        ...style.responsive?.[device],
      };
}
function clearInheritedBorderWidths(style: object, own: Record<string, StyleValue>) {
  if (own.borderWidth === undefined) return;
  for (const [, key] of BORDER_WIDTH_FIELDS) {
    if (own[key] === undefined) delete record(style)[key];
  }
}

export function resolveResponsiveStyle<T extends ResponsiveStyle>(
  style: T,
  device: WebsiteDevice,
): T {
  if (device === "desktop") return style;
  const root = record(style);
  const tablet = deviceOverrides(style, "tablet");
  const result = { ...style, ...tablet } as T;
  clearInheritedBorderWidths(result, tablet);
  if (
    root.columns !== undefined &&
    tablet.columns === undefined &&
    style.responsive?.desktop?.columns === undefined
  )
    Object.assign(result, { columns: Math.min(Number(root.columns), 2) });
  if (root.paddingTopTabletOverlap !== undefined)
    Object.assign(result, { paddingTopOverlap: root.paddingTopTabletOverlap });
  if (device === "mobile") {
    if (
      tablet.direction === undefined &&
      style.responsive?.desktop?.direction === undefined &&
      root.direction === "Horizontal"
    )
      Object.assign(result, { direction: "Vertical" });
    if (tablet.columns === undefined && style.responsive?.desktop?.columns === undefined)
      Object.assign(result, { columns: 1 });
    const mobile = deviceOverrides(style, "mobile");
    Object.assign(result, mobile);
    clearInheritedBorderWidths(result, mobile);
    if (root.paddingTopMobileInset !== undefined)
      Object.assign(result, { paddingTopInset: root.paddingTopMobileInset });
    if (root.paddingTopMobileOverlap !== undefined)
      Object.assign(result, { paddingTopOverlap: root.paddingTopMobileOverlap });
  }
  return result;
}
/** Remove a desktop/legacy key as well as its override when resetting; undefined survives Puck history. */
export function resetResponsiveStyle<T extends ResponsiveStyle>(
  style: T,
  device: WebsiteDevice,
  keys: readonly string[],
): Partial<T> {
  if (device === "desktop") return {};
  const responsive = { ...style.responsive },
    next = { ...responsive[device] };
  const patch: Record<string, unknown> = {};
  for (const key of keys) {
    delete next[key];
    if (device === "mobile") patch[`${key}Mobile`] = undefined;
  }
  if (device === "tablet" && keys.includes("columns")) patch.columnsTablet = undefined;
  if (device === "mobile" && keys.some((key) => key.startsWith("background")))
    patch.backgroundMobileMode = undefined;
  if (Object.keys(next).length) responsive[device] = next;
  else delete responsive[device];
  return {
    ...patch,
    responsive: Object.keys(responsive).length ? responsive : undefined,
  } as Partial<T>;
}
export function changeResponsiveStyle<T extends ResponsiveStyle>(
  style: T,
  device: WebsiteDevice,
  patch: Partial<T>,
): Partial<T> {
  if (device === "desktop") {
    const tracked = Object.fromEntries(
      Object.entries(patch).filter(([key, value]) => allowed.has(key) && value !== undefined),
    );
    return Object.keys(tracked).length
      ? ({
          ...patch,
          responsive: {
            ...style.responsive,
            desktop: { ...style.responsive?.desktop, ...tracked },
          },
        } as Partial<T>)
      : patch;
  }
  const global: Record<string, unknown> = {},
    overrides = { ...style.responsive?.[device] };
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.has(key)) {
      global[key] = value;
      continue;
    }
    if (value === undefined) delete overrides[key];
    else if (["string", "number", "boolean"].includes(typeof value))
      overrides[key] = value as StyleValue;
  }
  return {
    ...global,
    responsive: { ...style.responsive, [device]: defined(overrides) },
  } as Partial<T>;
}
export function hasResponsiveOverride(
  style: ResponsiveStyle,
  device: WebsiteDevice,
  keys: readonly string[],
) {
  const overrides = deviceOverrides(style, device);
  return device !== "desktop" && keys.some((key) => overrides[key] !== undefined);
}
/** Class tokens, never HTML or a CSS rule. Keep existing authored IDs untouched. */
export function safeClasses(value: unknown) {
  return typeof value === "string"
    ? value
        .split(/\s+/)
        .filter((token) => /^-?[_a-zA-Z]+[\w-]*$/.test(token))
        .slice(0, 20)
        .join(" ")
    : "";
}
