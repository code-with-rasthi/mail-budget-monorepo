import type { CSSProperties } from "react";
import type { BlockStyle } from "@/components/editor/mock-data";
import { templateWebImage } from "../../lib/template-images.ts";

type Background = Pick<
  BlockStyle,
  "background" | "backgroundType" | "backgroundOpacity" | "gradientTo" | "gradientAngle"
>;

export function safeBackgroundImage(value: unknown): string {
  if (typeof value !== "string" || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value))
    return "";
  if (/^\/(?!\/)/.test(value)) return value;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? value
      : "";
  } catch {
    return "";
  }
}
export const BACKGROUND_POSITIONS = [
  "left top",
  "center top",
  "right top",
  "left center",
  "center center",
  "right center",
  "left bottom",
  "center bottom",
  "right bottom",
];
const image = (value: unknown) => {
  const url = safeBackgroundImage(value);
  return url ? `url(${JSON.stringify(templateWebImage(url))})` : "none";
};
const position = (value: string | undefined) =>
  BACKGROUND_POSITIONS.includes(value || "") ? value! : "center center";
const size = (value: string | undefined) =>
  ["cover", "contain", "auto"].includes(value || "") ? value! : "cover";
const repeat = (value: string | undefined) =>
  ["no-repeat", "repeat", "repeat-x", "repeat-y"].includes(value || "") ? value! : "no-repeat";

export function backgroundImageVariables(
  style: Partial<BlockStyle>,
): Record<string, string | number> {
  if (getBackgroundType(style) !== "image") return {};
  const desktop = image(style.backgroundImage);
  return {
    "--background-image": desktop,
    "--background-size": size(style.backgroundSize),
    "--background-position": position(style.backgroundPosition),
    "--background-repeat": repeat(style.backgroundRepeat),
    "--background-image-opacity": Math.max(0, Math.min(100, style.backgroundOpacity ?? 100)) / 100,
    "--phone-background-image":
      style.backgroundMobileMode === "none"
        ? "none"
        : style.backgroundMobileMode === "custom" && style.backgroundImageMobile
          ? image(style.backgroundImageMobile)
          : desktop,
    "--phone-background-size": size(style.backgroundSizeMobile || style.backgroundSize),
    "--phone-background-position": position(
      style.backgroundPositionMobile || style.backgroundPosition,
    ),
    "--phone-background-repeat": repeat(style.backgroundRepeatMobile || style.backgroundRepeat),
  };
}

export function getBackgroundType(value: Pick<Background, "backgroundType" | "gradientTo">) {
  // Existing templates/drafts predate the explicit type. Keep their authored gradients.
  return value.backgroundType ?? (value.gradientTo ? "gradient" : "solid");
}

export function backgroundStyle(
  value: Background,
): Pick<CSSProperties, "backgroundColor" | "backgroundImage"> {
  const opacity = Math.max(0, Math.min(100, value.backgroundOpacity ?? 100));
  const colour = (input: string) =>
    opacity === 100 ? input : `color-mix(in srgb, ${input} ${opacity}%, transparent)`;
  if (getBackgroundType(value) === "gradient")
    return {
      // Apply opacity to the background alone, without fading text or stacking a solid fill below it.
      backgroundColor: "transparent",
      backgroundImage: `linear-gradient(${value.gradientAngle ?? 180}deg, ${colour(value.background)}, ${colour(value.gradientTo || "#FFFFFF")})`,
    };
  return { backgroundColor: colour(value.background), backgroundImage: undefined };
}
