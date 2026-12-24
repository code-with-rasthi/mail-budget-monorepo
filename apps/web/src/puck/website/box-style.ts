import type { CSSProperties } from "react";
import type { BlockStyle } from "@/components/editor/mock-data";
import { backgroundStyle } from "./background.ts";
import { paddingStyles } from "../shared/padding.ts";
import { marginStyles } from "../shared/margin.ts";
import { borderWidthCss } from "../shared/border.ts";
import { usesLegacyWidgetStyles } from "./widget-style.ts";
import { SITE_FONTS, siteFontStack, type SiteFont } from "./site-appearance.ts";

export const websiteShadows: Record<string, string> = {
  None: "none",
  Soft: "0 3px 12px #1520380d",
  Medium: "0 8px 25px #1520381c",
  Strong: "0 12px 35px #15203830",
};

export function boxStyle(value: BlockStyle): CSSProperties {
  const contentWidth = "calc(100cqw - clamp(var(--site-gutter, 24px), 8cqw, 100px) * 2)";
  const fluidFontSize = `calc(${value.fontSize * 100}cqw / var(--fluid-text-reference-width, 1280))`;
  const weights: Record<string, number> = {
    Regular: 400,
    Medium: 500,
    Semibold: 600,
    Bold: 700,
  };
  return {
    width: value.contentWidth
      ? usesLegacyWidgetStyles(value)
        ? contentWidth
        : `min(100%, ${contentWidth})`
      : value.outerGutter
        ? "calc(100% - var(--site-gutter, 24px) * 2)"
        : value.widthMode === "Fill"
          ? "100%"
          : value.widthMode === "Hug"
            ? "fit-content"
            : `min(100%, ${value.width}px)`,
    maxWidth: value.contentWidth ? "var(--site-content-width, 1120px)" : value.maxWidth || "100%",
    height:
      value.heightMode === "Fill" ? "100%" : value.heightMode === "Hug" ? "auto" : value.height,
    minHeight: value.minHeight,
    ...paddingStyles(value),
    boxSizing: "border-box",
    position: value.position || "relative",
    top: value.top || undefined,
    right: value.right || undefined,
    bottom: value.bottom || undefined,
    left: value.left || undefined,
    zIndex: value.zIndex,
    ...marginStyles(value),
    color: value.color,
    ...backgroundStyle(value),
    backdropFilter: value.blur ? `blur(${value.blur}px)` : undefined,
    fontFamily:
      value.font === "Inter" && value.useSiteFont === false
        ? siteFontStack("Inter")
        : value.font === "Geist" || value.font === "Inter"
        ? "var(--font-geist-sans), Arial, sans-serif"
        : value.font === "Anton"
          ? "Anton, Impact, 'Arial Narrow', sans-serif"
          : SITE_FONTS.includes(value.font as SiteFont) ? siteFontStack(value.font as SiteFont) : value.font,
    fontWeight: weights[value.weight],
    fontSize: value.fluidText
      ? `clamp(${Math.min(value.minFontSize || 24, value.fontSize)}px, ${fluidFontSize}, ${value.fontSize}px)`
      : `${value.fontSize}${value.fontUnit.toLowerCase()}`,
    letterSpacing: value.letterSpacing,
    lineHeight: value.lineHeight,
    textAlign: value.align as CSSProperties["textAlign"],
    borderStyle: "solid",
    borderWidth: borderWidthCss(value),
    borderColor: value.borderColor,
    borderTopLeftRadius: value.radiusTopLeft ?? value.radius,
    borderTopRightRadius: value.radiusTopRight ?? value.radius,
    borderBottomLeftRadius: value.radiusBottomLeft ?? value.radius,
    borderBottomRightRadius: value.radiusBottomRight ?? value.radius,
    boxShadow: websiteShadows[value.shadow],
    opacity: value.opacity / 100,
    display: "flex",
    flexDirection: "column",
    justifyContent:
      value.verticalAlign === "middle"
        ? "center"
        : value.verticalAlign === "bottom"
          ? "flex-end"
          : "flex-start",
    overflow: value.clip ? "clip" : undefined,
  };
}
