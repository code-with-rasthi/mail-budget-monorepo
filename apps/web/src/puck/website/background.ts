import type { CSSProperties } from "react";
import type { BlockStyle } from "@/components/editor/mock-data";

type Background = Pick<
  BlockStyle,
  "background" | "backgroundType" | "backgroundOpacity" | "gradientTo" | "gradientAngle"
>;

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
