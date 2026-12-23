import { isPaintHex } from "../shared/palette.ts";
import type { ResponsiveStyle } from "../shared/responsive-style.ts";
import { resolveSitePaint, type SiteAppearance } from "./site-appearance.ts";

/** Missing version identifies documents authored before neutral widget defaults.
 * Read this at render time; never migrate or rewrite a customer's saved style. */
export function usesLegacyWidgetStyles(style: Pick<ResponsiveStyle, "styleVersion">) {
  return style.styleVersion !== 2;
}

export type SubscribeLayout = "auto" | "inline" | "stacked";
export const imageObjectFit = (fit: unknown): "cover" | "contain" | "none" =>
  fit === "Contain" ? "contain" : fit === "Original" ? "none" : "cover";
export function resolveSubscribeLayout(
  value: unknown,
  legacy = false,
  compact = false,
): SubscribeLayout {
  const layout = value === "inline" || value === "stacked" ? value : "auto";
  // Older documents and compact arrow-only forms retain their inline appearance.
  return layout === "auto" && (legacy || compact) ? "inline" : layout;
}

export type MenuTheme = {
  activeColor: string;
  hoverColor: string;
  popupBackground: string;
  popupColor: string;
  gap: number;
  popupRadius: number;
};
export type SubscribeTheme = {
  background: string;
  inputColor: string;
  placeholderColor: string;
  buttonBackground: string;
  buttonColor: string;
  radius: number;
  buttonRadius: number;
  inputSize: number;
  buttonSize: number;
};
export const defaultMenuTheme: MenuTheme = {
  activeColor: "#071C4D",
  hoverColor: "#2370D5",
  popupBackground: "#EEF7FF",
  popupColor: "#566B82",
  gap: 20,
  popupRadius: 10,
};
export const defaultSubscribeTheme: SubscribeTheme = {
  background: "#FFFFFF",
  inputColor: "#071C4D",
  placeholderColor: "#8A9BA7",
  buttonBackground: "#2370D5",
  buttonColor: "#FFFFFF",
  radius: 100,
  buttonRadius: 100,
  inputSize: 16,
  buttonSize: 14,
};
type Theme = MenuTheme | SubscribeTheme;
const colour = (input: unknown, fallback: string) =>
  isPaintHex(input) ? input : fallback;
const number = (input: unknown, fallback: number, min: number, max: number) =>
  typeof input === "number" && Number.isFinite(input)
    ? Math.min(max, Math.max(min, input))
    : fallback;
function normalize<T extends Theme>(input: unknown, defaults: T): T {
  const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [
      key,
      typeof fallback === "string"
        ? colour(value[key], fallback)
        : number(
            value[key],
            fallback,
            key.endsWith("Size") ? 8 : 0,
            key.endsWith("Size") ? 72 : key === "gap" ? 120 : 200,
          ),
    ]),
  ) as T;
}
export const normalizeMenuTheme = (value?: unknown) => normalize(value, defaultMenuTheme);
export const normalizeSubscribeTheme = (value?: unknown) => normalize(value, defaultSubscribeTheme);
function themeVariables<T extends Theme>(name: string, values: T, theme: unknown, legacy: boolean, appearance?: SiteAppearance) {
  const authored = theme && typeof theme === "object" ? (theme as Record<string, unknown>) : {};
  const resolved = appearance ? resolveSitePaint(values, appearance) : values;
  // Legacy widgets use their original CSS unless the property has been customized.
  return Object.fromEntries(
    Object.entries(resolved)
      .filter(([key, value]) => !legacy || authored[key] !== undefined || value !== values[key as keyof T])
      .map(([key, value]) => [
        `--${name}-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
        typeof value === "number" ? `${value}px` : value,
      ]),
  );
}

export function menuThemeVariables(
  theme: unknown,
  legacy = false,
  appearance?: SiteAppearance,
): Record<string, string | number> {
  return themeVariables("menu", normalizeMenuTheme(theme), theme, legacy, appearance);
}
export function subscribeThemeVariables(
  theme: unknown,
  compact = false,
  legacy = false,
  appearance?: SiteAppearance,
): Record<string, string | number> {
  const values = normalizeSubscribeTheme(theme);
  const authored = theme && typeof theme === "object" ? (theme as Record<string, unknown>) : {};
  if (compact && authored.inputSize === undefined) values.inputSize = 12;
  return themeVariables("subscribe", values, theme, legacy, appearance);
}
