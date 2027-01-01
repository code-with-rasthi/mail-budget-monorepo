import { localRasterImage } from "../puck/shared/image-crop.ts";

export function contentUrl(
  value: unknown,
  options: { baseUrl?: string; image?: boolean; web?: boolean } = {},
) {
  if (typeof value !== "string") return null;
  const source = value.trim();
  if (!source || /[\u0000-\u0020\u007f\\]/.test(source) || source.startsWith("//")) return null;
  if (!options.image && /^(mailto:[^<>"\s]+|tel:\+?[\d().-]+)$/i.test(source)) return source;
  if (source.startsWith("/") || (!options.image && source.startsWith("#"))) {
    if (options.web) return source;
    try {
      const base = new URL(options.baseUrl ?? "");
      if (!["https:", "http:"].includes(base.protocol)) return null;
      // A section link stays on the page; any other short link starts from the home page.
      return new URL(source, source.startsWith("#") ? base : base.origin).href;
    } catch {
      return null;
    }
  }
  try {
    const url = new URL(source);
    return ["https:", "http:"].includes(url.protocol) && url.hostname ? url.href : null;
  } catch {
    return null;
  }
}
export function contentImageUrl(value: unknown, options: { baseUrl?: string; web?: boolean; allowLocal?: boolean } = {}) {
  return options.allowLocal && localRasterImage(value) ? value : contentUrl(value, { ...options, image: true });
}
