import type { ComponentData } from "@puckeditor/core";
import type { BlockStyle } from "../../../../components/editor/mock-data.ts";
import { defaultQuery, type WebsiteProps, type WebsiteRoot } from "../../model.ts";
import { logoipsumHeader } from "../logoipsum/document.ts";
import type { WebsiteTemplate } from "../template-model.ts";
import { asset, block, centered, columns, copy, heading, ink, landscape, page, paper, pill, posts, section, signup, stack, yellow } from "./blocks.ts";
import { home } from "./home.ts";
import { about, advertise, contact, newsletter, privacy } from "./pages.ts";

const nav = [
  { label: "Advertise", href: "/advertise", pageId: "advertise" },
  { label: "Newsletter", href: "/newsletter", pageId: "newsletter" },
  { label: "About", href: "/about", pageId: "about" },
  { label: "Contact", href: "/contact", pageId: "contact" },
];
const mark = "/template-images/noma/mark.svg";
const brand = (id: string, size: number) => stack(id, "Noma brand", [
  block("Logo", `${id}-mark`, "Noma mark", {
    widthMode: "Fixed", width: size, heightMode: "Fixed", height: size, alt: "Noma", fit: "Contain",
  }, { src: mark, href: "/" }),
  pill(`${id}-name`, "Noma", "/", "home", false, { fontSize: size, borderWidth: 0,
    paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 }),
], { direction: "Horizontal", widthMode: "Hug", alignItems: "center", gap: 8,
  responsive: { mobile: { direction: "Horizontal", gap: 5, widthMode: "Hug" } } });

const header = structuredClone(logoipsumHeader);
const headerBar = header.content[0].props;
const [, headerMenu, headerSubscribe, headerAccount] = headerBar.content as ComponentData[];
headerBar.id = "noma-header";
headerBar.name = "Noma header";
Object.assign(headerBar.style as BlockStyle, {
  cssClass: "noma-header", radius: 100, minHeight: 52, maxWidth: 1360, background: "#FFFFFFCC",
  blur: 32, gap: 24, paddingTop: 0, paddingBottom: 0, paddingLeft: 48, paddingRight: 48,
  alignItems: "center",
  responsive: {
    tablet: { direction: "Horizontal", paddingLeft: 22, paddingRight: 22, gap: 13 },
    mobile: { direction: "Horizontal", paddingLeft: 12, paddingRight: 12, gap: 6 },
  },
} satisfies Partial<BlockStyle>);
const headerBrand = brand("header-brand", 24);
const headerBrandStyle = headerBrand.props.style as BlockStyle;
Object.assign(headerBrandStyle, {
  widthMode: "Fill", align: "left", justifyContent: "start", marginLeft: 0, marginRight: 0,
  responsive: { mobile: { ...headerBrandStyle.responsive?.mobile, widthMode: "Fill" } },
} satisfies Partial<BlockStyle>);
Object.assign(headerMenu.props, { id: "noma-menu", items: nav });
Object.assign(headerMenu.props.style, {
  color: ink, font: "Outfit", useSiteFont: false, widthMode: "Hug", fontSize: 16, marginLeft: 0, marginRight: 0,
});
Object.assign(headerMenu.props.theme, { gap: 32, activeColor: ink, hoverColor: ink, popupBackground: paper, popupColor: ink });
Object.assign(headerSubscribe.props, { id: "noma-header-subscribe", pageId: "home" });
Object.assign(headerSubscribe.props.style, {
  url: "/#subscribe", color: ink, background: yellow, borderWidth: 0, radius: 100,
  paddingTop: 8, paddingBottom: 8, paddingLeft: 15, paddingRight: 15, marginLeft: 0, marginRight: 0,
});
Object.assign(headerSubscribe.props.hover, { background: "#E6DF33", color: ink, borderColor: "#E6DF33" });
Object.assign(headerAccount.props, { id: "noma-account", iconOnly: true });
Object.assign(headerAccount.props.style, { color: ink, marginLeft: 0, marginRight: 0 });
headerBar.content = [headerBrand, headerMenu, headerSubscribe, headerAccount];

const footerMenu = (id: string, title: string, items: WebsiteProps["Menu"]["items"]) =>
  stack(id, title, [
    heading(`${id}-title`, title, { fontSize: 16, minFontSize: 16, letterSpacing: 0, weight: "Medium" }, "h3"),
    block("Menu", `${id}-links`, title, { fontSize: 15, widthMode: "Hug" }, {
      items, layout: "vertical", theme: { gap: 14, activeColor: ink, hoverColor: ink },
    }),
  ], { gap: 15 });

const footer = { root: { props: { title: "Global footer", partOnly: true } }, content: [
  section("footer", "Noma footer", [
    block("Container", "footer-subscribe", "Newsletter signup section", { cssClass: "noma-footer-signup", gap: 42,
      maxWidth: 895, align: "center", alignItems: "center", responsive: { mobile: { gap: 24 } },
    }, { anchor: "subscribe", content: [
      centered("footer-signup-intro", "Get the latest stories and insights delivered to your inbox.",
        "Subscribe to receive original articles, curated insights, emerging trends, and fresh perspectives directly in your inbox."),
      signup("footer-email"),
    ] }),
    stack("footer-panel", "Footer links and publication information", [
      columns("footer-lead", [
        brand("footer-brand", 28),
        copy("footer-introduction", "Noma is an independent publication delivering original stories, valuable insights, and fresh perspectives across culture, creativity, business, and contemporary life.",
          { fontSize: 16 }),
      ]),
      columns("footer-link-columns", [
        footerMenu("footer-explore", "Explore", [{ label: "Home", href: "/", pageId: "home" },
          { label: "Journal", href: "/newsletter", pageId: "newsletter" }, nav[0], { ...nav[2], label: "About Us" }]),
        footerMenu("footer-legal", "Legal", [nav[3], { label: "Privacy Policy", href: "/privacy", pageId: "privacy" }]),
        footerMenu("footer-social", "Follow", [
          { label: "Facebook", href: "https://www.facebook.com/" }, { label: "LinkedIn", href: "https://www.linkedin.com/" },
          { label: "Instagram", href: "https://www.instagram.com/" },
        ]),
        stack("footer-office", "Office", [heading("office-title", "Office", { fontSize: 16, minFontSize: 16, letterSpacing: 0 }, "h3"),
          copy("office-details", "hello@example.com\n+1 (212) 555-0142\nNew York, USA", { fontSize: 15, lineHeight: 2.2 })], { gap: 10 }),
      ], [25, 25, 25, 25], { gap: 16, responsive: { mobile: { gap: 26 } } }, [25, 25, 25, 25], [50, 50]),
      copy("copyright", "© 2026 Noma. All rights reserved.",
        { align: "center", fontSize: 12, borderTopWidth: 1, borderColor: "#D1D0CA", paddingTop: 20 }),
    ], { maxWidth: 1360, minHeight: 450, widthMode: "Fill", align: "center", paddingTop: 56, paddingRight: 48,
      paddingBottom: 31, paddingLeft: 48, background: "#FFFFFFE6", blur: 28, radius: 15, gap: 26,
      justifyContent: "space-between",
      responsive: { mobile: { minHeight: 0, paddingTop: 26, paddingLeft: 20, paddingRight: 20, paddingBottom: 22 } },
    }),
  ], { ...landscape(asset("footer"), "center bottom"), cssClass: "noma-footer", maxWidth: 0, minHeight: 1102,
    gap: 80, paddingBottom: 40, justifyContent: "space-between",
    responsive: { tablet: { minHeight: 880, gap: 55 }, mobile: { minHeight: 0, gap: 64, paddingBottom: 20 } },
  }),
] };

const article = page("article", "Article", "/articles", [
  section("article-intro", "Article introduction", [
    block("ArticleTitle", "article-title", "Article title", { fontSize: 74, minFontSize: 35, fluidText: true, lineHeight: 1.04, letterSpacing: -2 }),
    block("ArticleExcerpt", "article-excerpt", "Article description", { fontSize: 21, lineHeight: 1.4 }),
    block("ArticleAuthors", "article-authors", "Article authors and date", { fontSize: 15, widthMode: "Hug" }, {
      showImages: true, showDate: true, showReadingTime: true, avatarSize: 32,
    }),
    block("ArticleCover", "article-cover", "Article cover", { radius: 15, cssClass: "noma-article-cover", clip: true }),
  ], { maxWidth: 1140, paddingTop: 138, gap: 22, responsive: { tablet: { paddingTop: 112 }, mobile: { paddingTop: 105 } } }),
  section("article-content", "Article body", [
    block("ArticleBody", "article-body", "Article content", { fontSize: 18, lineHeight: 1.65 }),
  ], { maxWidth: 786, paddingTop: 0, responsive: { tablet: { paddingTop: 0 }, mobile: { paddingTop: 0 } } }),
  section("related", "Read next", [
    block("Heading", "related-title", "Read next", { fontSize: 42 }, { level: "h2", text: "Read next" }),
    posts("related-posts", { query: { ...defaultQuery, count: 3, source: "related" } }),
    pill("related-link", "View all articles", "/newsletter", "newsletter"),
  ], { paddingTop: 20 }),
]);

const pages = [home, newsletter, advertise, about, contact, privacy];
const blankRoot: Partial<WebsiteRoot> = { title: "Blank page", background: paper };
export const nomaTemplate: WebsiteTemplate = {
  id: "noma", version: 1, name: "Noma", tone: "editorial", previewHref: "/templates/noma",
  description: "An independent editorial website with panoramic photography, a searchable article archive, and advertising and contact pages.",
  pages, parts: { header, footer }, articleTemplate: article.data,
  layouts: [{ id: "blank", name: "Blank page", data: { root: { props: blankRoot }, content: [] } }],
  presets: [], sections: [],
  assets: [],
  blockDefaults: { Posts: { dataSource: "shared-demo", cardAppearance: "standard" }, Logo: { src: mark } },
};
