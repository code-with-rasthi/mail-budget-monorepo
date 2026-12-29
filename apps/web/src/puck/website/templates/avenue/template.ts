import { accountWidgetProps } from "../../model.ts";
import type { WebsiteTemplate } from "../template-model";
import { aeraAssets as a } from "../aera/assets.ts";
import { block, brown, copy, cream, group, heading, ink, link, page, publication, section, signup, signupTheme } from "./blocks.ts";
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

const signupPhotoPairs = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
const signupBand = section("subscribe", "Subscribe to Avenue", [
  group("subscribe-collage", "Newsletter signup and photos", [
    ...signupPhotoPairs.map((corner) => block("Image", `signup-${corner}`, `Signup photos (${corner})`, {
      alt: "", cssClass: `avenue-flyer avenue-flyer-${corner}`, widthMode: "Hug", position: "absolute",
    }, { src: `/templates/avenue/signup/${corner}.png`, loading: "lazy" })),
    heading("subscribe-title", "Subscribe to our newsletter\nand stay up to date with\nwhat matters.", {
      align: "center", color: "#302019", cssClass: "avenue-signup-title", fontSize: 64,
      minFontSize: 31, weight: "Medium", letterSpacing: -1.8, lineHeight: 65 / 64,
    }, "h2", "<em>Subscribe to our newsletter<br>and stay up to date with<br>what matters.</em>"),
    signup("footer-signup", true, 592),
  ], {
    cssClass: "avenue-signup", verticalAlign: "middle", gap: 48, paddingLeft: 18, paddingRight: 18,
    responsive: { mobile: { gap: 24 } },
  }),
], {
  background: cream, maxWidth: 1440, padding: 0, paddingTop: 0, paddingBottom: 0,
  paddingLeft: 0, paddingRight: 0, responsive: {},
});

const footer = {
  root: { props: { title: "Global footer", partOnly: true, background: "#FFFFFF", customCss: `
:scope { padding-top: 0; }
.avenue-signup {
  --fluid-text-reference-width: 1440;
  min-height: clamp(470px, 55.5556cqw, 800px);
  isolation: isolate;
}
.avenue-signup > [data-direction] { width: min(100%, 41.1cqw, 592px); margin-inline: auto; }
.avenue-signup-title > h2 { font-family: var(--font-avenue-cormorant, Georgia), Georgia, serif; }
.avenue-signup form { min-height: 0; padding: 3px; }
.avenue-signup form button[type="submit"] { min-width: min(9.2cqw, 132px); padding-block: clamp(8px, .84cqw, 12px); }
.avenue-flyer { z-index: -1; }
.avenue-flyer img { width: var(--avenue-photo-width); height: auto; }
.avenue-flyer-top-left { --avenue-photo-width: min(15.3cqw, 220px); top: 16%; left: 7.7%; }
.avenue-flyer-top-right { --avenue-photo-width: min(13.9cqw, 200px); top: 7.6%; right: 6.6%; }
.avenue-flyer-bottom-left { --avenue-photo-width: min(11.3cqw, 162px); bottom: 11.6%; left: 11.8%; }
.avenue-flyer-bottom-right { --avenue-photo-width: min(13.4cqw, 193px); bottom: 14%; right: 5.8%; }
@container (max-width: 680px) {
  .avenue-signup { min-height: 440px; }
  .avenue-signup > [data-direction] { width: min(100%, 410px); }
  .avenue-flyer img { width: clamp(60px, 18cqw, 100px); }
  .avenue-flyer-top-left, .avenue-flyer-top-right { top: 6%; }
  .avenue-flyer-bottom-left, .avenue-flyer-bottom-right { bottom: 6%; }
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
  version: 3,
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
