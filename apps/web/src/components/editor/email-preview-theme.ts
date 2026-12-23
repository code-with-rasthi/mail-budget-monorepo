type Rgb = [number, number, number];
export type EmailPreviewTheme = "light" | "dark";

const darkCanvas: Rgb = [29, 31, 35];
const lightText: Rgb = [242, 242, 245];
const darkText: Rgb = [24, 25, 28];
const cssRgb = (value: Rgb) => `rgb(${value.join(", ")})`;

function rgb(value: string | null): Rgb | undefined {
  const hex = value?.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit.repeat(2)).join("") : hex;
    return [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16)) as Rgb;
  }
  const css = value?.match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*(1(?:\.0+)?))?\s*\)$/i);
  if (css) return css.slice(1, 4).map(Number) as Rgb;
}

function luminance(color: Rgb) {
  const [red, green, blue] = color.map((channel) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function contrast(a: Rgb, b: Rgb) {
  const first = luminance(a) + 0.05;
  const second = luminance(b) + 0.05;
  return Math.max(first, second) / Math.min(first, second);
}

export function darkPreviewSurface(color: Rgb): Rgb {
  const brightness = luminance(color);
  const chroma = Math.max(...color) - Math.min(...color);
  if (brightness < 0.20 || chroma >= 70) return color;
  const shade = Math.round(29 + (1 - brightness) * 37);
  return [shade, shade + 2, shade + 6];
}

export function darkPreviewText(color: Rgb, surface: Rgb): Rgb {
  if (contrast(color, surface) >= 4.5) return color;
  const target = contrast(lightText, surface) > contrast(darkText, surface) ? lightText : darkText;
  for (const amount of [0.35, 0.6, 0.8]) {
    const blended = color.map((value, index) => Math.round(value + (target[index] - value) * amount)) as Rgb;
    if (contrast(blended, surface) >= 4.5) return blended;
  }
  if (contrast(target, surface) >= 4.5) return target;
  return luminance(surface) < 0.179 ? [255, 255, 255] : [0, 0, 0];
}

/** Theme a disposable preview document. The renderer's HTML stays available for export. */
export function emailPreviewDocument(html: string, theme: EmailPreviewTheme) {
  const empty = { html, hasLogo: false, hasHeaderLogo: false };
  if (theme === "light" || typeof DOMParser === "undefined") return empty;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.body;
  const scheme = doc.querySelector('meta[name="color-scheme"]') ?? doc.createElement("meta");
  scheme.setAttribute("name", "color-scheme");
  scheme.setAttribute("content", "dark");
  if (!scheme.parentNode) doc.head.append(scheme);
  doc.documentElement.style.colorScheme = "dark";

  function visit(el: HTMLElement, parent: Rgb, inheritedInk: Rgb, paintedPhoto = false) {
    const style = el.style;
    if (!style) return;
    const photo = paintedPhoto || el.hasAttribute("background") || style.backgroundImage.includes("url(");
    const source = rgb(style.backgroundColor) ?? rgb(el.getAttribute("bgcolor"));
    const surface = source && !photo ? darkPreviewSurface(source) : source ?? parent;
    if (!photo && (source || el === body)) {
      style.backgroundColor = cssRgb(surface);
      if (el.hasAttribute("bgcolor")) {
        el.setAttribute("bgcolor", `#${surface.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`);
      }
    }
    const authoredInk = rgb(style.color) ?? rgb(el.getAttribute("color"));
    const ink = authoredInk ?? inheritedInk;
    if (!photo && (authoredInk || source || el === body)) {
      style.color = cssRgb(darkPreviewText(ink, surface));
    }
    for (const child of el.children) visit(child as HTMLElement, surface, ink, photo);
  }

  visit(body, darkCanvas, darkText);
  return {
    html: `<!doctype html>${doc.documentElement.outerHTML}`,
    hasLogo: !!doc.querySelector("img[data-email-logo]"),
    hasHeaderLogo: !!doc.querySelector('img[data-email-logo="header"], img[data-email-logo="attribution"]'),
  };
}
