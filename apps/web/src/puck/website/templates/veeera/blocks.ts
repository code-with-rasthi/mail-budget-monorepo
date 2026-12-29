import type { ComponentData, Data, DefaultComponents } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data";
import { defaultArchive } from "../../archive.ts";
import { accountWidgetProps, defaultQuery, websiteStyle, type WebsiteBlockType, type WebsiteRoot } from "../../model.ts";
import type { WebsiteTemplate } from "../template-model";
import { pageCss } from "./styles.ts";

export const navy = "#030E20";
export const blue = "#0643A6";
export const ink = "#071824";
export const muted = "#536076";
export const white = "#FFFFFF";
export const pale = "#F3F6F9";
export const gradient = { background: navy, backgroundType: "gradient", gradientTo: "#052D70", gradientAngle: 180 } satisfies Partial<BlockStyle>;
export const assets = {
  wordmark: "/templates/veeera/wordmark.png",
  wordmarkLight: "/templates/veeera/wordmark-light.png",
  signup: "/templates/veeera/signup.jpg",
  publication: "/templates/veeera/publication.jpg",
  table: "/templates/veeera/shared-table.jpg",
  window: "/templates/veeera/open-window.jpg",
  editor: "/templates/veeera/editor.jpg",
  reporter: "/templates/veeera/reporter.jpg",
  designer: "/templates/veeera/designer.jpg",
  checker: "/templates/veeera/fact-checker.jpg",
  reader: "/templates/veeera/reader.jpg",
  sponsor: "/templates/veeera/sponsor.jpg",
  art: "/templates/veeera/art.jpg",
  technology: "/templates/veeera/technology.jpg",
  lifestyle: "/templates/veeera/lifestyle.jpg",
  creativity: "/templates/veeera/creativity.jpg",
};

type Style = Partial<BlockStyle>;
export function block(type: WebsiteBlockType, id: string, name: string, style: Style = {}, props: Record<string, unknown> = {}): ComponentData {
  return { type, props: { id: "veeera-" + id, name, style: websiteStyle(type, { font: "Inter", color: ink, ...style }), ...props } };
}
export const group = (id: string, name: string, content: ComponentData[], style: Style = {}) =>
  block("Container", id, name, { gap: 20, ...style }, { content });
export const section = (id: string, name: string, content: ComponentData[], style: Style = {}, anchor?: string) =>
  block("Section", id, name, { gap: 0, ...style }, { content, ...(anchor ? { anchor } : {}) });
export const wrap = (id: string, content: ComponentData[], style: Style = {}) =>
  group(id, "Section content", content, {
    align: "center", maxWidth: 1248, paddingLeft: 24, paddingRight: 24, gap: 44, ...style,
  });
export const band = (id: string, name: string, content: ComponentData[], style: Style = {}, anchor?: string) =>
  section(id, name, [wrap(id + "-content", content)], {
    paddingTop: 100, paddingBottom: 100,
    responsive: { mobile: { paddingTop: 56, paddingBottom: 56 } }, ...style,
  }, anchor);

export const grid = (columns: number, gap = 24, tablet = columns): Style =>
  ({ direction: "Grid", columns, columnsTablet: tablet, columnsMobile: 1, gap });
export const title = (id: string, text: string, style: Style = {}, level = "h2") =>
  block("Heading", id, text.replaceAll("\n", " "), {
    fontSize: 48, fluidText: true, minFontSize: 30, lineHeight: 1.12, letterSpacing: -1.6, weight: "Medium", ...style,
  }, { text, level });
export const text = (id: string, text: string, style: Style = {}) =>
  block("Text", id, id.replaceAll("-", " "), { color: muted, fontSize: 16, lineHeight: 1.5, ...style }, { text });
export const rich = (id: string, html: string, style: Style = {}) =>
  block("RichText", id, id.replaceAll("-", " "), { color: muted, fontSize: 17, lineHeight: 1.65, ...style }, { html, accentColor: blue });
export const photo = (id: string, src: string, alt: string, ratio: string, style: Style = {}) =>
  block("Image", id, alt, { alt, fit: "Cover", radius: 14, cssClass: "veeera-photo-" + ratio, ...style }, { src, loading: "lazy" });
export const h3 = (id: string, value: string, style: Style = {}) =>
  title(id, value, { fontSize: 27, minFontSize: 21, letterSpacing: -0.65, ...style }, "h3");
export const intro = (id: string, heading: string, copy: string) =>
  group(id, "Section introduction", [
    title(id + "-title", heading, { align: "center" }),
    text(id + "-intro", copy, { align: "center", maxWidth: 760 }),
  ], { gap: 16, align: "center" });
export const link = (id: string, label: string, url: string, pageId?: string, style: Style = {}) =>
  block("Button", id, label, {
    label, url, widthMode: "Hug", radius: 100, borderWidth: 1, borderColor: ink,
    paddingLeft: 24, paddingRight: 24, paddingTop: 13, paddingBottom: 13, fontSize: 14, ...style,
  }, { icon: "none", ...(pageId ? { pageId } : {}) });

export const contact = { label: "Contact", href: "/advertise#contact", pageId: "advertise" };
const newsletter = { label: "Newsletter", href: "/newsletter", pageId: "newsletter" };
const advertise = { label: "Advertise", href: "/advertise", pageId: "advertise" };
const about = { label: "About", href: "/about", pageId: "about" };
export const legal = [
  { label: "Privacy Policy", href: "/privacy", pageId: "privacy" },
  { label: "Terms & Conditions", href: "/terms", pageId: "terms" },
];
type Link = { label: string; href: string; pageId?: string };
export const menu = (id: string, name: string, items: Link[], layout: "horizontal" | "vertical", style: Style = {}) =>
  block("Menu", id, name, { color: muted, fontSize: 14, ...style }, {
    layout, items, theme: { activeColor: style.color === "#C0CBDA" ? white : blue, hoverColor: "#3184FF", gap: layout === "horizontal" ? 28 : 12,
      popupBackground: navy, popupColor: white, popupRadius: 12 },
  });

export const signupTheme = {
  background: white, inputColor: ink, placeholderColor: muted, buttonBackground: blue,
  buttonColor: white, radius: 100, buttonRadius: 100, inputSize: 16, buttonSize: 16,
};
const signup = (id: string, maxWidth: number, align = "left") => block("SubscribeForm", id, "Email signup", {
  maxWidth, align, cssClass: "veeera-email-form",
}, { placeholder: "Email address", label: "Subscribe", compact: false, layout: "inline", showIcon: false, theme: signupTheme });
export const hero = (id: string, heading: string, description: string, extra: ComponentData[] = [], style: Style = {}) =>
  section(id + "-hero", "Page introduction", [
    wrap(id + "-hero-content", [
      title(id + "-title", heading, { fontSize: 68, minFontSize: 36, weight: "Semibold", color: white, align: "center", letterSpacing: -2.7 }, "h1"),
      text(id + "-description", description, { fontSize: 20, color: "#C0CBDA", maxWidth: 680, align: "center" }),
      ...extra,
    ], { align: "center", gap: 24, cssClass: "veeera-hero-content" }),
  ], { ...gradient, paddingTop: 75, paddingBottom: 116, responsive: { mobile: { paddingTop: 55, paddingBottom: 72 } }, ...style });

const logo = (id: string, src: string) => block("Logo", id, "Veeera logo", {
  alt: "Veeera", width: 118, widthMode: "Fixed", responsive: { mobile: { width: 98 } },
}, { src, href: "/" });
const part = (name: string, content: ComponentData[]): Data<DefaultComponents, Partial<WebsiteRoot>> => ({ root: { props: { title: name, partOnly: true } }, content });
export const header = part("Global header", [
  section("header", "Header", [wrap("header-content", [
    logo("header-logo", assets.wordmarkLight),
    menu("main-menu", "Main navigation", [advertise, newsletter, about, contact], "horizontal", { color: "#C0CBDA" }),
    link("header-subscribe", "Subscribe", "/#subscribe", "home", { background: blue, color: white, borderWidth: 0, fontSize: 12 }),
    { type: "Account", props: { ...accountWidgetProps({ color: white, fontSize: 13, padding: 8 }), id: "veeera-account" } },
  ], {
    direction: "Horizontal", verticalAlign: "middle", gap: 24, cssClass: "veeera-header",
    paddingTop: 24, paddingBottom: 24,
    responsive: { mobile: { direction: "Horizontal", paddingTop: 12, paddingBottom: 12, paddingLeft: 16, paddingRight: 16, gap: 8 } },
  })], { background: navy }),
]);
const footerMenu = (id: string, label: string, items: Link[]) =>
  group(id, label, [text(id + "-label", label, { weight: "Medium", fontSize: 14 }), menu(id + "-links", label, items, "vertical")]);
export const social = {
  instagram: "https://www.instagram.com/",
  linkedin: "https://www.linkedin.com/",
  facebook: "https://www.facebook.com/",
};
export const footer = part("Global footer", [
  band("footer", "Publication and links", [
    group("footer-columns", "Footer columns", [
      group("footer-brand", "Publication", [
        logo("footer-logo", assets.wordmark),
        text("footer-description", "Veeera is an independent publication delivering original stories, valuable insights, and fresh perspectives across culture, creativity, business, and contemporary life.", { fontSize: 14, maxWidth: 480 }),
        block("SocialLinks", "footer-social", "Social links", { color: muted }, {
          items: Object.entries(social).map(([icon, href]) => ({ icon, href, label: icon[0].toUpperCase() + icon.slice(1) })),
        }),
      ]),
      group("footer-links", "Footer links", [
        footerMenu("footer-explore", "Explore", [{ label: "Home", href: "/", pageId: "home" }, newsletter, advertise, { ...about, label: "About Us" }]),
        footerMenu("footer-legal", "Legal", [contact, ...legal]),
        group("footer-office", "Office", [text("office-label", "Office", { weight: "Medium", fontSize: 14 }),
          rich("office-details", '<p><a href="mailto:hello@example.com">hello@example.com</a></p><p>New York, USA</p>', { fontSize: 14 }),
        ]),
      ], { ...grid(3, 16), columnsMobile: 2 }),
    ], { ...grid(2, 48), cssClass: "veeera-footer" }),
  ]),
  section("copyright", "Copyright", [text("copyright-label", "© 2026 Veeera. All rights reserved.", { align: "center", fontSize: 12 })],
    { borderWidth: 1, borderColor: "#E9EDF1", padding: 20 }),
]);

export const signupBand = section("signup-band", "Newsletter signup band", [
  group("signup-content", "Subscribe to Veeera", [
    title("signup-title", "Get the latest stories and insights delivered to your inbox.", { color: white, maxWidth: 490 }),
    text("signup-description", "Subscribe to receive original articles, curated insights, emerging trends, and fresh perspectives directly in your inbox.", { color: "#C0CBDA", maxWidth: 480 }),
    signup("signup-form", 466),
  ], { gap: 28, verticalAlign: "middle", paddingLeft: 100, paddingRight: 60, paddingTop: 74, paddingBottom: 74,
    responsive: { tablet: { paddingLeft: 48, paddingRight: 36 }, mobile: { paddingLeft: 24, paddingRight: 24, paddingTop: 54, paddingBottom: 54 } },
    cssClass: "veeera-signup-copy" }),
  photo("signup-image", assets.signup, "Two readers look at their phones outdoors in warm sunlight", "square", { radius: 0, cssClass: "veeera-signup-image" }),
], { ...grid(2, 0), background: "#030811", cssClass: "veeera-signup" }, "subscribe");
export const homeHero = hero("home", "Better Ideas.\nMeaningful Experiences.",
  "Discover original stories, fresh perspectives, and meaningful insights on the world around you.",
  [signup("hero-form", 544, "center")], { paddingTop: 105, paddingBottom: 140 });

export const posts = (id: string, count: number, source = defaultQuery.source, cssClass = "veeera-cards", archive = false) =>
  block("Posts", id, "Article query", { cssClass, ...(cssClass.includes("veeera-cards-dark") ? { color: white } : {}) }, {
    dataSource: "shared-demo", query: { ...defaultQuery, count, source },
    layout: archive ? "archive-grid" : "grid", cardAppearance: "editorial", cardRadius: 14, showMeta: true,
    ...(archive ? { archive: { ...defaultArchive, initialCount: 10, batchSize: 3, gap: 24, searchPlaceholder: "Search stories" } } : {}),
  });

export function page(id: string, name: string, path: string, content: ComponentData[], includeSignup = false): WebsiteTemplate["pages"][number] {
  const props: Partial<WebsiteRoot> = { title: name, background: white, contentWidth: 1200, gutter: 24, customCss: pageCss };
  return {
    id, name, path,
    data: {
      root: { props },
      content: [
        block("SitePart", id + "-header", "Global header", {}, { part: "header" }),
        ...content, ...(includeSignup ? [signupBand] : []),
        block("SitePart", id + "-footer", "Global footer", {}, { part: "footer" }),
      ],
    },
  };
}

export const cards = (id: string, items: string[][]) => group(id, "Editorial cards", items.map(([icon, name, copy], index) =>
  group(id + "-" + index, name, [
    text(id + "-mark-" + index, icon, { widthMode: "Fixed", width: 52, align: "center", background: "#F0F2F4", radius: 99, padding: 12 }),
    group(id + "-card-copy-" + index, name, [h3(id + "-heading-" + index, name), text(id + "-copy-" + index, copy)], { gap: 12 }),
  ], { borderWidth: 1, borderColor: "#CCD4DF", radius: 8, padding: 28, gap: 72 }),
), grid(3));

