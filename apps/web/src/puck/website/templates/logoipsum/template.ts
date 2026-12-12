import type { WebsiteTemplate } from "../template-model";
import { logoipsumAssets } from "./assets.ts";
import {
  logoipsumHome,
  logoipsumBlank,
  logoipsumHeader,
  logoipsumFooter,
  logoipsumHero,
  logoipsumArticle,
  logoipsumMenu,
  logoipsumSignupTheme,
} from "./document.ts";

export const logoipsumTemplate: WebsiteTemplate = {
  id: "logoipsum",
  version: 1,
  name: "Logoipsum",
  tone: "sand",
  description:
    "An editorial design with a cinematic hero and warm burgundy footer. Home foundation; more sections to follow.",
  previewHref: "/templates/logoipsum",
  pages: [{ id: "home", name: "Logoipsum Home", path: "/", data: logoipsumHome }],
  layouts: [
    { id: "blank", name: "Blank page", data: logoipsumBlank },
    { id: "home", name: "Logoipsum Home", data: logoipsumHome },
  ],
  parts: { header: logoipsumHeader, footer: logoipsumFooter },
  articleTemplate: logoipsumArticle,
  presets: [
    { id: "hero", name: "Logoipsum hero", blocks: [logoipsumHero] },
    { id: "header", name: "Logoipsum header layout", blocks: logoipsumHeader.content },
    { id: "footer", name: "Logoipsum footer layout", blocks: logoipsumFooter.content },
  ],
  sections: [
    {
      id: "hero",
      name: "Editorial signup hero",
      category: "Heroes",
      description: "Architectural image, signup form and an editable inset card.",
      preview: "/templates/logoipsum/previews/hero.svg",
      blocks: [logoipsumHero],
    },
  ],
  assets: Object.entries(logoipsumAssets).map(([id, src]) => ({
    id,
    src,
    name: id.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase()),
  })),
  blockDefaults: {
    Logo: { src: logoipsumAssets.logo },
    Menu: {
      items: logoipsumMenu,
      theme: {
        activeColor: "#102A3A",
        hoverColor: "#7B3030",
        popupBackground: "#FFFFFF",
        popupColor: "#283640",
        popupRadius: 6,
        gap: 30,
      },
    },
    Button: { icon: "none", style: { background: "#7B3030", color: "#FFFFFF", radius: 4 } },
    SubscribeForm: { icon: "", showIcon: false, theme: logoipsumSignupTheme },
    Posts: { dataSource: "demo" },
    Carousel: { dataSource: "demo" },
  },
};
