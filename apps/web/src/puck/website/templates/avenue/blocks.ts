import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import { defaultQuery, websiteStyle, type WebsiteBlockType } from "../../model.ts";
import type { WebsiteTemplate } from "../template-model";

export const ink = "#35251E";
export const cream = "#F8F3EE";
export const brown = "#624434";
export const description = "Bold ideas, compelling stories, and fresh perspectives on a world that never stands still.";
export const publication = "Avenue is a sample independent publication about culture, creativity, and everyday life.";

export function block(type: WebsiteBlockType, id: string, name: string,
  style: Partial<BlockStyle> = {}, props: Record<string, unknown> = {}): ComponentData {
  return { type, props: { id: `avenue-${id}`, name, style: websiteStyle(type, { color: ink, ...style }), ...props } };
}

export const grid = (columns = 2, columnsMobile = 1) => ({
  direction: "Grid" as const, columns, columnsTablet: Math.min(columns, 3), columnsMobile,
});
export const group = (id: string, name: string, content: ComponentData[], style: Partial<BlockStyle> = {}) =>
  block("Container", id, name, { gap: 20, ...style }, { content });
export const section = (id: string, name: string, content: ComponentData[], style: Partial<BlockStyle> = {}) =>
  block("Section", id, name, { background: style.background ?? "transparent" }, {
    anchor: id,
    content: [group(`${id}-inner`, name, content, {
      maxWidth: 1280, align: "center", gap: 48,
      paddingTop: 88, paddingBottom: 88, paddingLeft: 40, paddingRight: 40,
      responsive: {
        tablet: { paddingLeft: 28, paddingRight: 28 },
        mobile: { padding: 20, paddingTop: 48, paddingBottom: 48, gap: 28 },
      },
      ...style, background: "transparent",
    })],
  });

const serif = { font: "Georgia", fluidText: true, fontSize: 58, minFontSize: 32, lineHeight: 1.06, letterSpacing: -1.7 } satisfies Partial<BlockStyle>;
export const heading = (id: string, value: string, style: Partial<BlockStyle> = {}, level = "h2", html?: string) =>
  block("Heading", id, value.replaceAll("\n", " "), { ...serif, ...style }, {
    text: value, level, ...(html ? { inlineContent: { html } } : {}),
  });
export const copy = (id: string, value: string, style: Partial<BlockStyle> = {}) =>
  block("Text", id, id.replaceAll("-", " "), { color: "#66574F", lineHeight: 1.55, fontSize: 16, ...style }, { text: value });
export const photo = (id: string, src: string, alt: string, cssClass = "", loading = "lazy") =>
  block("Image", id, alt || "Decorative photo", { alt, fit: "Cover", cssClass, radius: 0 }, { src, loading });
export const link = (id: string, label: string, url: string, pageId?: string, style: Partial<BlockStyle> = {}) =>
  block("Button", id, label, {
    label, url, widthMode: "Hug", fontSize: 13, radius: 99, borderWidth: 1, borderColor: "#CCBBB0",
    paddingTop: 8, paddingBottom: 8, paddingLeft: 16, paddingRight: 16, ...style,
  }, { icon: "none", ...(pageId ? { pageId } : {}) });

export const signupTheme = {
  background: "#FFFFFF", inputColor: ink, placeholderColor: "#706158",
  buttonBackground: brown, buttonColor: "#FFFFFF", radius: 8, buttonRadius: 5,
};
export const signup = (id: string, center = false, maxWidth = 445) =>
  block("SubscribeForm", id, "Newsletter signup", { maxWidth, align: center ? "center" : "left" }, {
    placeholder: "Email address", label: "Subscribe", layout: "inline", showIcon: false, theme: signupTheme,
  });

export const posts = (id: string, count: number, query: Partial<typeof defaultQuery> = {},
  { cssClass, layout = "grid", ...props }: Record<string, unknown> = {}) =>
  block("Posts", id, "Articles", { cssClass: typeof cssClass === "string" ? cssClass : "" }, {
    dataSource: "shared-demo", layout, query: { ...defaultQuery, count, ...query },
    cardAppearance: "editorial", cardRadius: 0, showMeta: true, ...props,
  });

export function titleBand(id: string, title: string, intro: string, button?: ComponentData) {
  return section(`${id}-banner`, "Page introduction", [
    group(`${id}-banner-grid`, "Title and introduction", [
      heading(`${id}-title`, title, { fontSize: 72, minFontSize: 40 }, "h1"),
      group(`${id}-details`, "Page details", [copy(`${id}-intro`, intro, { maxWidth: 450 }), ...(button ? [button] : [])],
        { gap: 12, cssClass: "avenue-details" }),
    ], { ...grid(), cssClass: "avenue-split", gap: 36 }),
  ], { background: cream, paddingTop: 68, paddingBottom: 68 });
}

export const form = (id: string, button: string, fields: FormField[]) =>
  block("Form", id, "Contact form", {}, {
    layout: "two-column", fields, submitLabel: button,
    theme: { ...defaultFormTheme, labelColor: ink, fieldColor: ink, borderColor: "#DED3CA",
      focusColor: brown, buttonBackground: brown, buttonHover: "#4A3023", buttonRadius: 3, radius: 2 },
  });
export const field = (id: string, label: string, type: FormField["type"], width: FormField["width"],
  required = true): FormField => ({ id, label, type, width, required, placeholder: "", options: [] });

const pageCss = `
:scope { padding-top: 0; }
.avenue-split > [data-direction="Grid"] { grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); align-items: end; }
.avenue-details { justify-self: stretch; }
.avenue-image img { aspect-ratio: 4 / 3; }
.avenue-tall img { aspect-ratio: 1 / 1; }
.avenue-wide img { aspect-ratio: 2 / 1; }
.avenue-portrait img { aspect-ratio: 3 / 4; }
.avenue-featured [data-layout="grid"] { gap: 20px; }
.avenue-featured [data-layout="grid"] > article:first-child { grid-column: 1 / -1; }
.avenue-featured [data-layout="grid"] > article:first-child > a { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 1fr); gap: 24px; }
.avenue-featured [data-layout="grid"] > article:first-child img { aspect-ratio: 2.35; }
.avenue-archive [data-grid-archive] > div:has(> [data-columns]) { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.avenue-archive [data-columns] { display: contents; }
.avenue-archive [data-columns]:first-child > article:first-child { grid-column: 1 / -1; }
.avenue-archive [data-columns]:first-child > article:first-child img { aspect-ratio: 3.1; }
.avenue-mosaic [data-layout="grid"] { grid-template-columns: minmax(0, 1fr) minmax(0, 1.8fr) minmax(0, 1fr); gap: 24px; }
.avenue-mosaic [data-layout="grid"] > article:nth-child(2) { grid-column: 2; grid-row: span 2; }
.avenue-mosaic [data-layout="grid"] > article:nth-child(2) img { aspect-ratio: .95; }
.avenue-benefits [data-layout="grid"] { grid-template-columns: minmax(0, 1fr) minmax(0, 2.2fr) minmax(0, 1fr); align-items: center; }
.avenue-benefits [data-layout="grid"] > article:nth-child(2) img { aspect-ratio: 1.65; }
.avenue-category-story [data-layout="grid"] { grid-template-columns: minmax(0, 1fr); }
.avenue-category-story [data-overlay] > a { aspect-ratio: 3 / 4; }
.avenue-article-cover img { width: 100%; aspect-ratio: 1.9; object-fit: cover; }
@container (max-width: 700px) {
  .avenue-split > [data-direction="Grid"], .avenue-mosaic [data-layout="grid"], .avenue-benefits [data-layout="grid"] { grid-template-columns: minmax(0, 1fr); }
  .avenue-archive [data-grid-archive] > div:has(> [data-columns]) { grid-template-columns: minmax(0, 1fr); }
  .avenue-archive [data-columns]:first-child > article:first-child img { aspect-ratio: 1.65; }
  .avenue-featured [data-layout="grid"] > article:first-child > a { display: block; }
  .avenue-mosaic [data-layout="grid"] > article:nth-child(2) { grid-column: auto; grid-row: auto; }
}
`;

export const page = (id: string, name: string, path: string, content: ComponentData[]): WebsiteTemplate["pages"][number] => ({
  id, name, path,
  data: {
    root: { props: pageSettings(name) },
    content: [
      block("SitePart", `${id}-header`, "Global header", {}, { part: "header" }),
      ...content,
      block("SitePart", `${id}-footer`, "Global footer", {}, { part: "footer" }),
    ],
  },
});

function pageSettings(title: string) {
  return { title, background: "#FFFFFF", contentWidth: 1200, gutter: 20, customCss: pageCss };
}
