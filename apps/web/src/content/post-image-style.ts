import type { BodyProps, BodyStyle, PostImageFrame } from "./model.ts";
import { WEBSITE_DEVICES, resolveResponsiveStyle, type WebsiteDevice } from "../puck/shared/responsive-style.ts";
import { websiteShadows } from "../puck/website/box-style.ts";
import { imageObjectFit } from "../puck/website/widget-style.ts";

export const POST_IMAGE_FRAME_KEYS = ["width", "height", "fit", "opacity", "shadow"] as const;

function boundedInteger(value: unknown, max: number, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(max, Math.round(value))) : fallback;
}

export function postEmailImageWidth(value: unknown) {
  const width = boundedInteger(value, 600);
  return width ? Math.max(24, width) : 0;
}

export function postImageFrame(value: PostImageFrame = {}, device: WebsiteDevice = "desktop") {
  const frame = resolveResponsiveStyle(value, device);
  return {
    width: boundedInteger(frame.width, 4000),
    height: boundedInteger(frame.height, 4000),
    fit: frame.fit === "Contain" || frame.fit === "Original" ? frame.fit : "Cover",
    opacity: boundedInteger(frame.opacity, 100, 100),
    shadow: frame.shadow === "Soft" || frame.shadow === "Medium" || frame.shadow === "Strong"
      ? frame.shadow : "None",
  } as const;
}

export function postImageStyle(
  image: Pick<BodyProps["BodyImage"], "emailWidth" | "webFrame">,
  style: Pick<BodyStyle, "align" | "radius">,
  target: "web" | "email",
  device?: WebsiteDevice,
): Record<string, string> {
  const picture: Record<string, string> = {
    display: "block", width: "100%", height: "auto", borderRadius: `${style.radius}px`,
  };
  const margin = style.align === "center" ? "0 auto" : style.align === "right" ? "0 0 0 auto" : "0";
  if (target === "email") {
    const width = postEmailImageWidth(image.emailWidth);
    return width ? { ...picture, maxWidth: `${width}px`, margin } : picture;
  }
  if (!image.webFrame) return picture;

  const properties = (forDevice: WebsiteDevice) => {
    const frame = postImageFrame(image.webFrame, forDevice);
    const customFraming = frame.width > 0 || frame.height > 0 || frame.fit !== "Cover";
    return {
      width: frame.width ? `${frame.width}px` : "100%",
      height: frame.height ? `${frame.height}px` : "auto",
      "object-fit": imageObjectFit(frame.fit),
      opacity: String(frame.opacity / 100),
      "box-shadow": websiteShadows[frame.shadow],
      "rail-aspect": customFraming ? "auto" : "1.85",
      "rail-max-height": customFraming ? "none" : "390px",
    };
  };
  const cssNames = ["width", "height", "object-fit", "opacity", "box-shadow"] as const;
  const frame = properties(device ?? "desktop");
  if (device) {
    return {
      ...picture, width: frame.width, height: frame.height, maxWidth: "100%", margin,
      objectFit: frame["object-fit"], opacity: frame.opacity, boxShadow: frame["box-shadow"],
    };
  }
  const variables = Object.fromEntries(WEBSITE_DEVICES.flatMap((breakpoint) =>
    Object.entries(properties(breakpoint)).map(([key, value]) => [`--post-image-${breakpoint}-${key}`, value]),
  ));
  const responsive = Object.fromEntries(cssNames.map((key) => [key.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
    `var(--post-image-${key}, var(--post-image-desktop-${key}))`]));
  return { ...picture, ...variables, ...responsive, maxWidth: "100%", margin };
}
