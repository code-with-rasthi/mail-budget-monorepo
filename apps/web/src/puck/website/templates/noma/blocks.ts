import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data.ts";
import { defaultQuery, websiteStyle, type WebsiteBlockType, type WebsiteProps, type WebsiteRoot } from "../../model.ts";
import type { WebsiteTemplate } from "../template-model.ts";
import { pageCss } from "./styles.ts";

export const paper = "#FCFCF7";
export const ink = "#1A1A1A";
export const muted = "#5B5C53";
export const yellow = "#F4F054";
export const white = "#FFFFFF";
export const asset = (name: string) => `/template-images/noma/${name}.webp`;

export function block<T extends WebsiteBlockType>(
  type: T, id: string, name: string, style: Partial<BlockStyle> = {}, props: Partial<WebsiteProps[T]> = {},
): ComponentData {
  return { type, props: { id: `noma-${id}`, name, style: websiteStyle(type, {
    font: "Outfit", useSiteFont: false, color: ink, ...style,
  }), ...props } };
}

export const stack = (id: string, name: string, content: ComponentData[], style: Partial<BlockStyle> = {}) =>
  block("Container", id, name, { gap: 16, ...style }, { content });

export function columns(id: string, content: ComponentData[], desktop: number[] = [50, 50], style: Partial<BlockStyle> = {}, tablet = desktop, mobile = [100]) {
  const { responsive, ...rest } = style;
  return block("Columns", id, id.replaceAll("-", " "), {
    gap: 32, ...rest, responsive: { mobile: { gap: 20, ...responsive?.mobile }, tablet: responsive?.tablet },
  }, { columnLayout: { desktop, tablet, mobile }, content });
}

export function section(id: string, name: string, content: ComponentData[], style: Partial<BlockStyle> = {}) {
  const { responsive, ...rest } = style;
  return block("Section", id, name, {
    align: "center", maxWidth: 1440, gap: 60, paddingTop: 100, paddingBottom: 100,
    paddingLeft: 40, paddingRight: 40, ...rest,
    responsive: {
      tablet: { paddingTop: 68, paddingBottom: 68, paddingLeft: 28, paddingRight: 28, gap: 40, ...responsive?.tablet },
      mobile: { paddingTop: 48, paddingBottom: 48, paddingLeft: 20, paddingRight: 20, gap: 28, ...responsive?.mobile },
    },
  }, { content, anchor: id });
}

export const heading = (id: string, text: string, style: Partial<BlockStyle> = {}, level: "h1" | "h2" | "h3" = "h2") =>
  block("Heading", id, text, {
    weight: "Regular", fontSize: 56, minFontSize: 33, fluidText: true, letterSpacing: -1.8, lineHeight: 1.1, ...style,
  }, { text, level });

export const copy = (id: string, text: string, style: Partial<BlockStyle> = {}) =>
  block("Text", id, id.replaceAll("-", " "), { color: muted, fontSize: 18, lineHeight: 1.4, ...style }, { text });

export const photo = (id: string, src: string, alt: string, height: number, style: Partial<BlockStyle> = {}) =>
  block("Image", id, alt, { heightMode: "Fixed", height, alt, radius: 12, fit: "Cover",
    responsive: { tablet: { height: Math.round(height * .78) }, mobile: { height: Math.min(height, 280) } },
    ...style,
  }, { src, loading: "lazy" });

export const pill = (id: string, label: string, url: string, pageId?: string, solid = false, style: Partial<BlockStyle> = {}) =>
  block("Button", id, label, {
    label, url, widthMode: "Hug", fontSize: 15, radius: 100, background: solid ? yellow : "transparent",
    borderColor: "#B2B3A8", borderWidth: solid ? 0 : 1,
    paddingTop: 11, paddingBottom: 11, paddingLeft: 24, paddingRight: 24, ...style,
  }, { icon: "none", pageId });

export const signup = (id: string, inHero = false) =>
  block("SubscribeForm", id, "Newsletter signup", {
    maxWidth: 541, align: inHero ? "right" : "center", cssClass: "noma-signup",
    responsive: { mobile: { align: "left" } },
  }, {
    placeholder: "Email address", label: "Subscribe", layout: "inline", compact: false, showIcon: false, font: "Outfit",
    theme: { background: inHero ? "#F9F9EF" : white, inputColor: inHero ? white : ink,
      placeholderColor: inHero ? white : muted, buttonBackground: yellow,
      buttonColor: ink, radius: 100, buttonRadius: 100, inputSize: 16, buttonSize: 16 },
  });

export const posts = (id: string, options: Partial<WebsiteProps["Posts"]>) =>
  block("Posts", id, "Articles", { cssClass: `noma-${id}` }, {
    dataSource: "shared-demo", layout: "grid", cardAppearance: "standard", query: defaultQuery, showMeta: true, cardRadius: 12,
    ...options,
  });

export const centered = (id: string, title: string, detail: string) =>
  stack(id, title, [heading(`${id}-heading`, title, { align: "center" }),
    copy(`${id}-detail`, detail, { align: "center", maxWidth: 688 })], { gap: 23, alignItems: "center" });

export const landscape = (src: string, backgroundPosition: string): Partial<BlockStyle> => ({
  backgroundType: "image", backgroundImage: src, backgroundPosition, backgroundSize: "cover", background: "#434A39",
});

export function hero(id: string, title: string, detail: string, image: string, crop: string, action?: ComponentData) {
  const home = id === "home";
  const description = copy(`${id}-hero-copy`, detail, { color: white, fontSize: 21, maxWidth: home ? 460 : 620,
    responsive: { mobile: { fontSize: 17 } },
  });
  return section(`${id}-hero`, "Page introduction", [
    heading(`${id}-title`, title, { color: white, fontSize: home ? 178 : 150, minFontSize: 40, lineHeight: 1,
      letterSpacing: home ? -7 : -6, responsive: { mobile: { letterSpacing: -1.8 } },
    }, "h1"),
    action ? columns(`${id}-hero-body`, [description, action], [53, 47], { gap: 15 }) : description,
  ], {
    ...landscape(image, crop), cssClass: "noma-hero", radius: 15, outerGutter: true, marginTop: 9,
    paddingTop: 104, paddingBottom: 65, paddingLeft: 72, paddingRight: 72, gap: 22, maxWidth: 1422,
    minHeight: home ? 800 : 502, verticalAlign: "bottom", clip: true,
    responsive: {
      tablet: { minHeight: home ? 630 : 415, paddingTop: 88, paddingBottom: 46, paddingLeft: 42, paddingRight: 42, gap: 20 },
      mobile: { minHeight: home ? 520 : 348, paddingTop: 100, paddingBottom: 28, paddingLeft: 20, paddingRight: 20, gap: 14 },
    },
  });
}

export function page(id: string, name: string, path: string, content: ComponentData[]): WebsiteTemplate["pages"][number] {
  const props: Partial<WebsiteRoot> = { title: name, background: paper, contentWidth: 1360, gutter: 9, customCss: pageCss };
  return { id, name, path, data: {
    root: { props },
    content: [
      block("SitePart", `${id}-header`, "Global header",
        { position: "absolute", zIndex: 5, top: "25px", left: "0px", cssClass: "noma-header-place" }, { part: "header" }),
      ...content,
      block("SitePart", `${id}-footer`, "Global footer",
        { cssClass: id === "privacy" ? "noma-footer-compact" : "noma-footer-place" }, { part: "footer" }),
    ],
  } };
}
