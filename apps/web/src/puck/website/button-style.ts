import type { BlockStyle } from "../../components/editor/mock-data.ts";
import { borderWidths } from "../shared/border.ts";
import { isPaintHex } from "../shared/palette.ts";
import { resolveResponsiveStyle } from "../shared/responsive-style.ts";
export type ButtonIconStyle = {
  position: "before" | "after";
  size: number;
  gap: number;
  colorMode: "inherit" | "custom";
  color: string;
};
export type ButtonHoverStyle = {
  enabled: boolean;
  duration: number;
  background?: string;
  color?: string;
  borderColor?: string;
  iconColor?: string;
  shadow?: "None" | "Soft" | "Medium" | "Strong";
  motion?: "lift";
};
export const defaultButtonIconStyle: ButtonIconStyle = {
  position: "before",
  size: 20,
  gap: 8,
  colorMode: "inherit",
  color: "#FFFFFF",
};
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const bounded = (value: unknown, fallback: number, max: number, min = 0) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
const colour = (value: unknown): string | undefined =>
  (isPaintHex(value) || value === "transparent")
    ? value
    : undefined;
export function normalizeButtonIconStyle(value?: unknown): ButtonIconStyle {
  const raw = record(value);
  return {
    position: raw.position === "after" ? "after" : "before",
    size: bounded(raw.size, 20, 64, 8),
    gap: bounded(raw.gap, 8, 64),
    colorMode: raw.colorMode === "custom" ? "custom" : "inherit",
    color: colour(raw.color) ?? defaultButtonIconStyle.color,
  };
}
export function buttonIconVariables(value?: unknown): Record<string, string> {
  const style = normalizeButtonIconStyle(value);
  return {
    "--button-icon-size": `${style.size}px`,
    "--button-icon-gap": `${style.gap}px`,
    "--button-icon-color": style.colorMode === "custom" ? style.color : "currentColor",
  };
}
const shadows = {
  None: "none",
  Soft: "0 3px 12px #1520380d",
  Medium: "0 8px 25px #1520381c",
  Strong: "0 12px 35px #15203830",
};
export function normalizeButtonHover(value?: unknown): ButtonHoverStyle {
  const raw = record(value);
  const result: ButtonHoverStyle = {
    enabled: raw.enabled === true,
    duration: bounded(raw.duration, 180, 2000),
  };
  for (const key of ["background", "color", "borderColor", "iconColor"] as const) {
    const valid = colour(raw[key]);
    if (valid !== undefined) result[key] = valid;
  }
  if (typeof raw.shadow === "string" && Object.hasOwn(shadows, raw.shadow))
    result.shadow = raw.shadow as ButtonHoverStyle["shadow"];
  if (raw.motion === "lift") result.motion = "lift";
  return result;
}
/** The link covers its button's border as well, so clicks on the edge count. */
export function buttonEdgeVariables(style: BlockStyle): Record<string, string> {
  const edges = (["desktop", "tablet", "mobile"] as const).map((device) => [
    `--button-edge-${device}`,
    Object.values(borderWidths(resolveResponsiveStyle(style, device))).map((width) => `${-width}px`).join(" "),
  ]);
  return edges.some(([, edge]) => /[1-9]/.test(edge)) ? Object.fromEntries(edges) : {};
}
/** Emit only explicitly enabled/authored effects. Missing props preserve old rendering. */
export function buttonHoverPresentation(value?: unknown) {
  const hover = normalizeButtonHover(value);
  const variables: Record<string, string> = {};
  const attributes: { "data-button-hover"?: string } = {};
  if (!hover.enabled) return { variables, attributes };
  variables["--button-hover-duration"] = `${hover.duration}ms`;
  const effects: string[] = [];
  for (const key of ["background", "color", "borderColor", "iconColor", "shadow"] as const) {
    const authored = hover[key];
    if (authored === undefined) continue;
    const property = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    effects.push(property);
    variables[`--button-hover-${property}`] =
      key === "shadow" ? shadows[authored as keyof typeof shadows] : authored;
  }
  if (hover.motion === "lift") effects.push("lift");
  attributes["data-button-hover"] = effects.join(" ");
  return { variables, attributes };
}

/** Hiding an arrow-only form icon exposes a text label rather than an empty submit button. */
export function subscribeButtonPresentation(
  compact: boolean,
  showIcon?: boolean,
  label = "Subscribe",
  fallback = "Subscribe",
) {
  const iconVisible = showIcon !== false;
  const effectiveCompact = compact && iconVisible;
  return {
    compact: effectiveCompact,
    showIcon: iconVisible,
    label: effectiveCompact ? "" : iconVisible || label.trim() ? label : fallback,
    ariaLabel: effectiveCompact ? fallback : label.trim() || fallback,
  };
}
