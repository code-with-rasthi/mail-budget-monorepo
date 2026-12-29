import { accountWidgetProps } from "../../model.ts";
import type { WebsiteTemplate } from "../template-model";
import { aeraAssets as a } from "../aera/assets.ts";
import { formaAssets as f } from "../forma/assets.ts";
import { block, brown, copy, cream, group, heading, ink, link, page, photo, publication, section, signup, signupTheme } from "./blocks.ts";
import { about, advertise, article, contact, hero, home, newsletter, privacy } from "./pages.ts";

const nav = [advertise, newsletter, about, contact].map(({ id, name, path }) => ({
  label: id === "newsletter" ? "Newsletter" : name, href: path, pageId: id,
}));
const menu = (id: string, items = nav, cssClass = "") =>
  block("Menu", id, "Navigation", { fontSize: 12, cssClass }, {
    layout: "horizontal", items,
    theme: { activeColor: brown, hoverColor: ink, popupBackground: cream, popupColor: ink, gap: 23 },
  });
const wordmark = (id: string) => link(id, "Avenue", "/", "home", {
  font: "Georgia", fontSize: 30, letterSpacing: -1.5, padding: 0, paddingLeft: 0, paddingRight: 0,
  borderWidth: 0, cssClass: "avenue-wordmark",
});
const header = {
  root: { props: {
    title: "Global header", partOnly: true, background: cream, customCss: `
:scope { padding-top: 0; }
.avenue-wordmark { font-style: italic; }
.avenue-header > [data-direction="Horizontal"] { align-items: center; }
.avenue-header-nav { min-width: 0; }
.avenue-header-nav nav a { text-transform: uppercase; letter-spacing: .13em; }
.avenue-header-nav nav > div { justify-content: space-evenly; }
@container (min-width: 901px) {
  .avenue-header .avenue-wordmark { position: absolute; left: 50%; transform: translateX(-50%); z-index: 1; }
  .avenue-header-nav nav > div > a:nth-child(2) { margin-inline-end: clamp(80px, 22cqw, 350px); }
}
@container (max-width: 900px) {
  .avenue-header-nav { margin-inline-start: auto; width: auto; }
}`,
  } },
  content: [group("header-bar", "Avenue header", [
    wordmark("header-wordmark"),
    menu("header-nav", nav, "avenue-header-nav"),
    link("header-subscribe", "Subscribe", "#subscribe", undefined, {
      fontSize: 12, paddingLeft: 10, paddingRight: 10, radius: 3, background: brown, color: "#FFFFFF",
    }),
    block("Account", "header-account", "Account", {}, {
      ...accountWidgetProps({ color: ink, fontSize: 13 }), iconOnly: true,
    }),
  ], {
    cssClass: "avenue-header", direction: "Horizontal", align: "center", maxWidth: 1440,
    paddingLeft: 36, paddingRight: 36, paddingTop: 10, paddingBottom: 10, gap: 13,
    responsive: {
      tablet: { paddingLeft: 20, paddingRight: 20 },
      mobile: { direction: "Horizontal", paddingLeft: 12, paddingRight: 12, gap: 6 },
    },
  })],
};

const signupBand = section("subscribe", "Subscribe to Avenue", [
  group("subscribe-collage", "Newsletter signup and photos", [
    photo("signup-top-left", a.gallery, "", "avenue-flyer avenue-flyer-tl"),
    photo("signup-top-right", a.magazine, "", "avenue-flyer avenue-flyer-tr"),
    photo("signup-bottom-left", a.cityTowers, "", "avenue-flyer avenue-flyer-bl"),
    photo("signup-bottom-right", f.coffee, "", "avenue-flyer avenue-flyer-br"),
    heading("subscribe-title", "Subscribe to our newsletter\nand engage with what matters.", { align: "center", fontSize: 54, minFontSize: 30 }),
    signup("footer-signup", true),
  ], { cssClass: "avenue-signup", gap: 25, paddingTop: 32, paddingBottom: 32 }),
], { background: cream });

const footer = {
  root: { props: { title: "Global footer", partOnly: true, background: "#FFFFFF", customCss: `
:scope { padding-top: 0; }
.avenue-signup { position: relative; isolation: isolate; }
.avenue-flyer { position: absolute; width: clamp(60px, 10cqw, 150px); z-index: -1; }
.avenue-flyer img { aspect-ratio: 1.3; object-fit: cover; border: 3px solid #fff; box-shadow: 0 6px 14px #3a291b2e; }
.avenue-flyer-tl { top: 0; left: 0; transform: rotate(-14deg); }
.avenue-flyer-tr { top: -8%; right: 2%; transform: rotate(13deg); }
.avenue-flyer-bl { bottom: -5%; left: 7%; transform: rotate(-12deg); }
.avenue-flyer-br { bottom: -10%; right: 0; transform: rotate(14deg); }
@container (max-width: 750px) {
  .avenue-flyer { opacity: .55; }
  .avenue-flyer-tl, .avenue-flyer-tr { top: -23px; }
  .avenue-flyer-bl, .avenue-flyer-br { bottom: -23px; }
}` } },
  content: [
    signupBand,
    section("footer", "Avenue footer", [
      wordmark("footer-wordmark"),
      group("footer-navigation", "About Avenue and page links", [
        copy("footer-intro", publication, { fontSize: 13, maxWidth: 320 }),
        menu("footer-menu", [...nav, { label: "Privacy Policy", href: "/privacy", pageId: "privacy" }]),
      ], { direction: "Horizontal", justifyContent: "space-between", gap: 18 }),
      block("Divider", "footer-divider", "Footer divider", { dividerColor: "#E7DFD8", dividerThickness: 1 }),
      copy("footer-copyright", "© Avenue. All rights reserved.", { fontSize: 12 }),
    ], { gap: 13, paddingTop: 42, paddingBottom: 40 }),
  ],
};

const layouts = [page("blank", "Blank page", "/", []), home, newsletter];
export const avenueTemplate: WebsiteTemplate = {
  id: "avenue",
  version: 2,
  name: "Avenue",
  description: "A warm editorial website with curved story cards and a magazine-style article archive.",
  tone: "editorial",
  previewHref: "/templates/avenue",
  pages: [home, newsletter, advertise, about, contact, privacy],
  layouts: layouts.map(({ id, name, data }) => ({ id, name, data })),
  parts: { header, footer },
  articleTemplate: article.data,
  presets: [{ id: "hero", name: "Avenue hero", blocks: [hero] }],
  sections: [
    { id: "hero", name: "Avenue hero", category: "Heroes", description: "A newsletter signup above curved story cards.", preview: a.gallery, blocks: [hero] },
  ],
  assets: [],
  blockDefaults: { SubscribeForm: { theme: signupTheme }, Posts: { dataSource: "shared-demo", cardAppearance: "editorial" } },
};
