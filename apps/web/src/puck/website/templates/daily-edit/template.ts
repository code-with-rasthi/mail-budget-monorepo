import { logoipsumAssets } from "../logoipsum/assets.ts";
import type { WebsiteTemplate } from "../template-model";
import { accountWidgetProps } from "../../model.ts";
import { about, advertise, services } from "./marketing.ts";
import { article, home, homeHero, newsletter } from "./pages.ts";
import { asset, block, button, copy, grid, group, ink, intro, page, section, signup, signupTheme, teal, white } from "./blocks.ts";
import { footerCss, headerCss } from "./styles.ts";

const pages = [home, newsletter, services, about, advertise];
const items = [home, newsletter, about, services, advertise].map(({ name, id, path }) => ({ label: name, href: path, pageId: id }));
items.splice(2, 0, { label: "Guides", href: "/#guides", pageId: "home" });
const navigation = (id: string, name: string, links: typeof items, layout: "horizontal" | "vertical") =>
  block("Menu", id, name, { fontSize: 13, padding: 0 }, {
    layout, items: links, theme: { activeColor: ink, hoverColor: teal, gap: layout === "vertical" ? 7 : 25 },
  });
const logo = (id: string) => block("Logo", id, "The Daily Edit logo", {
  alt: "The Daily Edit", widthMode: "Hug", maxWidth: 162,
}, { src: asset("logo.png"), href: "/" });

const header = {
  root: { props: { title: "Global header", partOnly: true, background: "transparent", customCss: headerCss } },
  content: [group("header", "Daily Edit navigation", [
    logo("header-logo"), navigation("header-nav", "Navigation", items, "horizontal"),
    button("header-join", "Join free", "#subscribe", undefined, { fontSize: 12, color: white, paddingTop: 6, paddingBottom: 6 }, true),
    block("Account", "header-account", "Account", {}, {
      ...accountWidgetProps({ color: ink, font: "Inter", padding: 6 }), iconOnly: true,
    }),
  ], { cssClass: "daily-header", maxWidth: 1200, outerGutter: true, direction: "Horizontal", padding: 6,
    paddingLeft: 13, paddingRight: 9, justifyContent: "space-between", gap: 10,
    background: "#EDF1F1", radius: 100, align: "center", marginTop: 12,
    responsive: { mobile: { direction: "Horizontal", gap: 5, paddingLeft: 10, paddingRight: 6 } },
  })],
};

const footLinks = (id: string, title: string, links: typeof items) => group(id, title, [
  copy(`${id}-title`, title, { fontSize: 12, letterSpacing: 1.4, weight: "Bold", color: ink }),
  navigation(`${id}-links`, title, links, "vertical"),
], { gap: 9 });
const footer = {
  root: { props: { title: "Global footer", partOnly: true, background: white, customCss: footerCss } },
  content: [block("Section", "footer", "Signup and footer", { cssClass: "daily-footer-gradient", paddingBottom: 36 }, { content: [
    section("subscribe", "Subscribe to The Daily Edit", [
      intro("subscribe", "Good mornings start with a good read.", "Join The Daily Edit and get one clear, useful email on tech, business and work each weekday."),
      signup("footer-form", 460),
    ], { maxWidth: 690, gap: 31, paddingTop: 112, paddingBottom: 108 }),
    section("footer-links", "Daily Edit footer", [group("footer-card", "Footer links and signup", [
      group("footer-brand", "The Daily Edit", [logo("footer-logo"),
        copy("footer-description", "One short email about technology, business and work. Read it in the morning, use it the same day.", { fontSize: 13 }),
        copy("footer-next", "Get the next issue", { fontSize: 13, weight: "Bold", color: ink }),
        signup("footer-compact", 266, true),
        block("Divider", "footer-divider", "Divider", { dividerColor: "#B6C3C3" }),
        copy("footer-copyright", "© The Daily Edit. All rights reserved.", { fontSize: 12 }),
      ], { gap: 15 }),
      footLinks("footer-read", "READ", [items[1], items[2]]),
      footLinks("footer-edit", "THE EDIT", items.slice(3)),
      group("footer-social", "Social links", [
        copy("footer-social-title", "FOLLOW", { fontSize: 12, letterSpacing: 1.4, weight: "Bold", color: ink }),
        block("SocialLinks", "social-links", "Social links", {}, { items: [
          { label: "Instagram", href: "https://www.instagram.com/", icon: logoipsumAssets.instagram },
          { label: "LinkedIn", href: "https://www.linkedin.com/", icon: logoipsumAssets.linkedin },
          { label: "Facebook", href: "https://www.facebook.com/", icon: logoipsumAssets.facebook },
        ] }),
      ]),
    ], { ...grid(4), cssClass: "daily-footer-card", background: "#EDF1F1", radius: 22, padding: 38, gap: 24,
      responsive: { mobile: { padding: 19, gap: 17 } },
    })], { paddingTop: 0, paddingBottom: 0 }),
  ] })],
};

export const dailyEditTemplate: WebsiteTemplate = {
  id: "daily-edit", version: 1, name: "The Daily Edit", tone: "editorial", previewHref: "/templates/daily-edit",
  description: "A clean editorial website for daily stories, with teal gradients and a searchable newsletter archive.",
  pages,
  layouts: [page("blank", "Blank page", "/", []), home, newsletter].map(({ id, name, data }) => ({ id, name, data })),
  parts: { header, footer },
  articleTemplate: article.data,
  presets: [{ id: "hero", name: "Daily Edit hero", blocks: [homeHero] }],
  sections: [], assets: [],
  blockDefaults: { SubscribeForm: { theme: signupTheme }, Posts: { dataSource: "shared-demo", cardRadius: 12 } },
};
