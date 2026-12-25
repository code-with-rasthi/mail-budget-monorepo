import type { Data } from "@puckeditor/core";
import {
  readSiteAppearance, resolveSiteColor, siteFontStack, siteHex, SITE_FONTS, type SiteFont,
} from "../puck/website/site-appearance.ts";

type Block = { type: string; props: Record<string, unknown> };
type Parts = { header: Data | null; pages: { path: string; data: Data }[] };

/** Every block of a document, in reading order. */
function* blocks(value: unknown): Generator<Block> {
  if (!value || typeof value !== "object") return;
  const { type, props } = value as Partial<Block>;
  if (typeof type === "string" && props && typeof props === "object") yield value as Block;
  for (const child of Object.values(value)) yield* blocks(child);
}

/** WCAG contrast of white text on a colour. */
function contrastWithWhite(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;

/**
 * The website's own accent and fonts, for screens we add to it: the colour of its
 * sign-up button, and the font of its headings and text.
 */
export function siteLook({ header, pages }: Parts) {
  const appearance = readSiteAppearance(header ?? undefined);
  const home = pages.find(({ path }) => path === "/")?.data;
  const all = [...blocks(home?.content), ...blocks(header?.content)];
  const paints = [
    ...all.filter(({ type }) => type === "SubscribeForm").map(({ props }) => record(props.theme).buttonBackground),
    ...all.filter(({ type }) => type === "Button").map(({ props }) => record(props.style).background),
  ].map((paint) => resolveSiteColor(paint, appearance));
  // White words must stay readable on the button.
  const accent = [...paints, ...(appearance?.colors ?? []).map(({ value }) => value)]
    .map(siteHex)
    .find((color) => color && contrastWithWhite(color) >= 4.5);
  const font = (type: string): SiteFont | undefined => {
    const used = record(all.find((block) => block.type === type)?.props.style).font;
    return SITE_FONTS.find((name) => name === used);
  };
  return {
    accent: accent ?? "#171717",
    headingFont: siteFontStack(appearance?.headingFont ?? font("Heading") ?? "Geist"),
    bodyFont: siteFontStack(appearance?.bodyFont ?? font("Text") ?? "Geist"),
  };
}
