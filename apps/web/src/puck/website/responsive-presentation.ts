import type { CSSProperties } from "react";
import type { BlockStyle } from "@/components/editor/mock-data";
import { paddingStyles } from "../shared/padding.ts";
import { marginStyles } from "../shared/margin.ts";
import { BORDER_WIDTH_FIELDS } from "../shared/border.ts";
import { usesLegacyWidgetStyles, imageObjectFit } from "./widget-style.ts";
import { boxStyle } from "./box-style.ts";
import { backgroundImageVariables, getBackgroundType } from "./background.ts";
import { deviceOverrides, resolveResponsiveStyle } from "../shared/responsive-style.ts";
import { layoutAlignment } from "../shared/responsive-layout.ts";
import { safeHex } from "./builder-model.ts";

const slotAlignmentEffects = ["slot-align", "slot-justify-items", "slot-justify-content", "slot-grow"];
const textGradientEffects = [
  "text-gradient-image",
  "text-gradient-fill",
  "text-gradient-selection",
  "text-gradient-selection-ink",
];

// Only authored overrides emit CSS. Old templates keep their automatic mobile layout.
const effects: Record<string, string[]> = {
  width: ["width"],
  widthMode: ["width", "flex", "max-width"],
  height: ["height"],
  heightMode: ["height", "image-flex"],
  maxWidth: ["max-width"],
  minHeight: ["min-height"],
  clip: ["overflow"],
  contentWidth: ["width", "max-width", "margin-left", "margin-right"],
  outerGutter: ["width", "margin-left", "margin-right"],
  align: ["text-align", "margin-left", "margin-right"],
  verticalAlign: ["justify-content"],
  padding: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  paddingUnit: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  marginUnit: ["margin-top", "margin-right", "margin-bottom", "margin-left"],
  position: ["position"],
  top: ["top"],
  right: ["right"],
  bottom: ["bottom"],
  left: ["left"],
  zIndex: ["z-index"],
  font: ["font-family"],
  useSiteFont: ["font-family"],
  weight: ["font-weight"],
  color: ["color"],
  textGradient: textGradientEffects,
  textGradientStart: textGradientEffects,
  textGradientEnd: textGradientEffects,
  fontSize: ["font-size"],
  fontUnit: ["font-size"],
  fluidText: ["font-size"],
  minFontSize: ["font-size"],
  letterSpacing: ["letter-spacing"],
  lineHeight: ["line-height"],
  background: ["background-color", "background-image"],
  backgroundType: ["background-color", "background-image", "media"],
  backgroundOpacity: ["background-color", "background-image", "media"],
  gradientTo: ["background-color", "background-image"],
  gradientAngle: ["background-image"],
  backgroundImage: ["media"],
  backgroundSize: ["media"],
  backgroundPosition: ["media"],
  backgroundRepeat: ["media"],
  borderColor: ["border-color"],
  borderWidth: ["border-width"],
  radius: [
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-left-radius",
    "border-bottom-right-radius",
  ],
  blur: ["backdrop-filter"],
  opacity: ["opacity"],
  shadow: ["box-shadow"],
  direction: ["slot-display", "slot-direction", "slot-child-flex", "slot-columns", ...slotAlignmentEffects],
  gap: ["slot-gap"],
  columns: ["slot-columns"],
  contentAlign: ["slot-align"],
  alignItems: ["slot-align", "slot-grow"],
  justifyItems: ["slot-justify-items", "slot-grow"],
  justifyContent: ["slot-justify-content", "slot-grow"],
  columnSpan: ["grid-column"],
  rowSpan: ["grid-row"],
  fit: ["image-fit"],
  overlay: ["overlay-color"],
  overlayOpacity: ["overlay-opacity"],
};
for (const side of ["Top", "Right", "Bottom", "Left"]) {
  effects[`padding${side}`] = [`padding-${side.toLowerCase()}`];
  effects[`margin${side}`] = [`margin-${side.toLowerCase()}`];
}
for (const [, key] of BORDER_WIDTH_FIELDS) effects[key] = ["border-width"];
for (const corner of ["TopLeft", "TopRight", "BottomLeft", "BottomRight"])
  effects[`radius${corner}`] = [
    `border-${corner.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()}-radius`,
  ];
const camel = (property: string) =>
  property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
const unitless = new Set(["opacity", "line-height", "font-weight", "z-index", "flex", "slot-grow"]);

export function textGradientValues(style: BlockStyle) {
  const start = safeHex(style.textGradientStart, safeHex(style.color, "#151515"));
  const end = safeHex(style.textGradientEnd, "#D6D6D6");
  return {
    "text-gradient-image": style.textGradient
      ? `linear-gradient(to bottom, ${start}, ${end})`
      : "none",
    "text-gradient-fill": style.textGradient ? "transparent" : "currentColor",
    "text-gradient-selection": style.textGradient
      ? `color-mix(in srgb, ${start} 32%, white)`
      : "Highlight",
    "text-gradient-selection-ink": style.textGradient ? "#151515" : "HighlightText",
  };
}

export function responsivePresentation(style: BlockStyle) {
  const variables: Record<string, string | number> = {};
  if (style.textGradient)
    for (const [key, value] of Object.entries(textGradientValues(style)))
      variables[`--block-${key}`] = value;
  const attributes: Record<string, string | undefined> = {};
  for (const device of ["tablet", "mobile"] as const) {
    // Legacy mobile overrides win over inherited tablet edits.
    const own = deviceOverrides(style, device);
    const baseKeys = Object.keys(style.responsive?.desktop ?? {});
    const inherited = [...baseKeys, ...Object.keys(style.responsive?.tablet ?? {})];
    const inheritedEffects = new Set(inherited.flatMap((key) => effects[key] ?? []));
    const relevantLegacy = Object.keys(own).filter((key) =>
      (effects[key] ?? []).some((effect) => inheritedEffects.has(effect)),
    );
    const keys =
      device === "tablet"
        ? inherited
        : [...inherited, ...relevantLegacy, ...Object.keys(style.responsive?.mobile ?? {})];
    // With no new responsive edits the legacy CSS alone remains authoritative.
    const autoStack =
      !usesLegacyWidgetStyles(style) &&
      device === "mobile" &&
      style.direction === "Horizontal" &&
      !style.responsive?.desktop?.direction &&
      !style.responsive?.tablet?.direction &&
      !style.responsive?.mobile?.direction &&
      !style.directionMobile;
    if (!style.responsive && style.paddingTopTabletOverlap === undefined && !autoStack) continue;
    const affected = new Set(keys.flatMap((key) => effects[key] ?? []));
    if (
      affected.has("color") &&
      (style.textGradient ||
        style.responsive?.tablet?.textGradient ||
        style.responsive?.mobile?.textGradient)
    ) {
      for (const effect of textGradientEffects) affected.add(effect);
    }
    if (autoStack) for (const effect of effects.direction) affected.add(effect);
    if (style.paddingTopTabletOverlap !== undefined) affected.add("padding-top");
    if (!affected.size) continue;
    const resolved = resolveResponsiveStyle(style, device);
    const css = boxStyle(resolved);
    const alignment = layoutAlignment(resolved);
    if (
      affected.has("media") &&
      getBackgroundType(resolved) === "image" &&
      resolved.position === "static"
    )
      affected.add("position");
    const prefix = device === "tablet" ? "--rt-" : "--rm-";
    const extra: Record<string, string | number> = {
      ...textGradientValues(resolved),
      flex: resolved.widthMode === "Fill" ? "1 1 0" : "0 0 auto",
      ...(resolved.maxWidth === 0 ? { "max-width": "none" } : {}),
      ...(getBackgroundType(resolved) === "image" && resolved.position === "static"
        ? { position: "relative" }
        : {}),
      "slot-display": resolved.direction === "Grid" ? "grid" : "flex",
      "slot-direction": resolved.direction === "Horizontal" ? "row" : "column",
      "slot-child-flex": resolved.direction === "Horizontal" ? "1 1 0" : "0 0 auto",
      "slot-gap": `${resolved.gap}px`,
      "slot-columns": `repeat(${Math.max(1, Math.min(4, resolved.columns || 1))},minmax(0,1fr))`,
      "slot-align": alignment.alignItems,
      "slot-justify-items": alignment.justifyItems,
      "slot-justify-content": alignment.justifyContent,
      "slot-grow": alignment.grow,
      "grid-column": `span ${resolved.columnSpan ?? 1}`,
      "grid-row": `span ${resolved.rowSpan ?? 1}`,
      "image-flex": resolved.heightMode === "Hug" ? "0 1 auto" : "1 1 0",
      "image-fit": imageObjectFit(resolved.fit),
      "overlay-color": resolved.overlay,
      "overlay-opacity": resolved.overlayOpacity / 100,
    };
    if (affected.has("media")) {
      const media = backgroundImageVariables({ ...resolved, backgroundType: "image" });
      variables[`${prefix}media-display`] =
        getBackgroundType(resolved) === "image" ? "block" : "none";
      for (const key of ["image", "size", "position", "repeat", "image-opacity"])
        variables[`${prefix}media-${key}`] = media[`--background-${key}`];
    }
    for (const property of affected) {
      if (property === "media") continue;
      let value = extra[property] ?? css[camel(property) as keyof CSSProperties];
      if (device === "mobile" && /^(padding|margin)-(top|right|bottom|left)$/.test(property)) {
        const [kind, side] = property.split("-");
        const key = `${kind}${side[0].toUpperCase()}${side.slice(1)}`;
        const mobile = style.responsive?.mobile ?? {};
        const sideEdited =
          mobile[key] !== undefined ||
          mobile[`${kind}Unit`] !== undefined ||
          (kind === "padding" && mobile.padding !== undefined);
        if (!sideEdited) {
          const legacySide =
            (style as unknown as Record<string, unknown>)[`${key}Mobile`] !== undefined;
          const inherited = resolveResponsiveStyle(style, "tablet");
          value =
            kind === "padding"
              ? paddingStyles(
                  legacySide
                    ? style
                    : {
                        ...inherited,
                        paddingTopInset: style.paddingTopMobileInset ?? style.paddingTopInset,
                        paddingTopOverlap:
                          style.paddingTopMobileOverlap ?? inherited.paddingTopOverlap,
                      },
                  legacySide ? "phone" : "desktop",
                )[key as "paddingTop"]
              : marginStyles(legacySide ? style : inherited, legacySide ? "phone" : "desktop")[
                  key as "marginTop"
                ];
        }
      }
      variables[`${prefix}${property}`] =
        value === undefined
          ? ({ "background-image": "none", overflow: "visible", "backdrop-filter": "none" }[
              property
            ] ?? "auto")
          : typeof value === "number" && !unitless.has(property)
            ? `${value}px`
            : value;
    }
    attributes[`data-responsive-${device}`] = [...affected].join(" ") || undefined;
  }
  return { variables, attributes };
}
