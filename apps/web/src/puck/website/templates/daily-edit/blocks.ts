import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { defaultCarousel, defaultQuery, websiteStyle, type WebsiteBlockType, type WebsiteProps } from "../../model.ts";
import { pageCss } from "./styles.ts";

export const teal = "#577274";
export const ink = "#1C2425";
export const muted = "#566368";
export const mist = "#EFF1F2";
export const white = "#FFFFFF";
export const asset = (name: string) => `/templates/daily-edit/${name}`;

export function block<Type extends WebsiteBlockType>(type: Type, id: string, name: string,
  style: Partial<BlockStyle> = {}, props: Partial<WebsiteProps[Type]> = {}): ComponentData {
  return { type, props: { id: `daily-edit-${id}`, name, style: websiteStyle(type, { font: "Inter", useSiteFont: false, color: ink, ...style }), ...props } };
}

export const grid = (columns: number, columnsMobile = 1): Partial<BlockStyle> => ({
  direction: "Grid", columns, columnsTablet: columns, columnsMobile,
});
export const group = (id: string, name: string, content: ComponentData[], style: Partial<BlockStyle> = {}) =>
  block("Container", id, name, { gap: 16, ...style }, { content });
export const section = (id: string, name: string, content: ComponentData[], style: Partial<BlockStyle> = {}) =>
  block("Section", id, name, { maxWidth: 1240, align: "center", gap: 32, paddingTop: 62, paddingBottom: 62,
    paddingLeft: 20, paddingRight: 20,
    responsive: { mobile: { paddingTop: 40, paddingBottom: 40, paddingLeft: 14, paddingRight: 14, gap: 22 } }, ...style }, { anchor: id, content });

export const heading = (id: string, text: string, style: Partial<BlockStyle> = {}, level: "h1" | "h2" | "h3" = "h2") =>
  block("Heading", id, text, { fluidText: true, fontSize: 48, minFontSize: 30, lineHeight: 1.12,
    letterSpacing: -2.4, weight: "Semibold", align: "center", ...style }, { text, level });
export const copy = (id: string, text: string, style: Partial<BlockStyle> = {}) =>
  block("Text", id, id.replaceAll("-", " "), { fontSize: 16, color: muted, lineHeight: 1.45, ...style }, { text });
export const intro = (id: string, title: string, subtitle = "") => group(`${id}-intro`, title, [
  heading(`${id}-title`, title),
  ...(subtitle ? [copy(`${id}-subtitle`, subtitle, { align: "center" })] : []),
], { gap: 14 });

export const photo = (id: string, src: string, alt: string, style: Partial<BlockStyle> = {}, loading: "eager" | "lazy" = "lazy") =>
  block("Image", id, alt || "Decoration", { alt, fit: "Cover", radius: 12, ...style }, { src, loading });
export const button = (id: string, label: string, url: string, pageId?: string, style: Partial<BlockStyle> = {}, solid = false) =>
  block("Button", id, label, { label, url, widthMode: "Hug", fontSize: 14, radius: 99, align: "center",
    borderWidth: 1, borderColor: ink, background: solid ? ink : white, color: solid ? white : ink,
    paddingTop: 10, paddingBottom: 10, paddingLeft: 18, paddingRight: 18, ...style },
  { icon: "arrow-right", iconStyle: { position: "after" }, ...(pageId ? { pageId } : {}) });

export const signupTheme = { background: white, inputColor: ink, placeholderColor: muted, buttonBackground: ink,
  buttonColor: white, radius: 100, buttonRadius: 100, inputSize: 14, buttonSize: 14 };
export const signup = (id: string, maxWidth = 516, compact = false) => block("SubscribeForm", id, "Newsletter signup",
  { maxWidth, align: compact ? "left" : "center", cssClass: "daily-signup-form" },
  { placeholder: "Your email", label: compact ? "Subscribe" : "Join free", compact, icon: "arrow-right", showIcon: true,
    layout: "inline", theme: signupTheme, font: "Inter" });

export const posts = (id: string, props: Partial<WebsiteProps["Posts"]> = {}) => block("Posts", id, "Articles", {}, {
  dataSource: "shared-demo", query: defaultQuery, layout: "grid", cardAppearance: "standard", cardRadius: 12,
  showMeta: true, ...props,
});
export const carousel = (id: string, name: string, props: Partial<WebsiteProps["Carousel"]> = {}) =>
  block("Carousel", id, name, { cssClass: `daily-carousel daily-${id}` }, {
    source: "posts", dataSource: "shared-demo", query: defaultQuery, videos: [], content: [],
    settings: { ...defaultCarousel, arrowPlacement: "split", gap: 22, cardRadius: 12 }, ...props,
  });

export function hero(id: string, title: string, subtitle: string, action?: ComponentData) {
  return section(`${id}-hero`, "Page introduction", [
    group(`${id}-headline`, "Headline and description", [
      heading(`${id}-title`, title, { color: white, fontSize: 60, minFontSize: 37, lineHeight: 68 / 60,
        letterSpacing: -3, maxWidth: 620 }, "h1"),
      copy(`${id}-description`, subtitle, { color: white, fontSize: 20, align: "center", maxWidth: 540 }),
    ], { gap: 12 }),
    ...(action ? [action] : []),
  ], { cssClass: "daily-hero", maxWidth: 0, gap: 34,
    paddingTop: id === "home" ? 124 : 86, paddingBottom: id === "home" ? 146 : 124,
    paddingLeft: 24, paddingRight: 24,
    responsive: { mobile: { paddingTop: 64, paddingBottom: 82, paddingLeft: 18, paddingRight: 18, gap: 25 } },
  });
}

export function page(id: string, name: string, path: string, content: ComponentData[]) {
  return { id, name, path, data: {
    root: { props: { title: name, contentWidth: 1200, gutter: 20, background: white, customCss: pageCss } },
    content: [
      block("SitePart", `${id}-header`, "Global header", { cssClass: id === "article" ? "daily-article-header" : "daily-header-place" }, { part: "header" }),
      ...content,
      block("SitePart", `${id}-footer`, "Global footer", {}, { part: "footer" }),
    ],
  } };
}

export const panel = (id: string, name: string, content: ComponentData[]) =>
  block("Section", `${id}-panel`, name, { cssClass: "daily-panel", background: white, outerGutter: true, radius: 24,
    marginTop: -24, clip: true, responsive: { mobile: { radius: 16 } },
  }, { content });
