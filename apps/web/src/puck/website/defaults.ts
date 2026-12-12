import type { Data, DefaultComponents } from "@puckeditor/core";
import type { WebsiteRoot } from "./model";
// Neutral defaults for adding a new widget. A template can override these through
// its registry entry; its authored page documents remain separate.
export const websiteAssets = {
  logo: "/editor/assets/publication-logo.svg",
  arrow: "/editor/assets/icons/arrow-right.svg",
  instagram: "/editor/assets/icons/instagram.svg",
  linkedin: "/editor/assets/icons/linkedin.svg",
  facebook: "/editor/assets/icons/facebook.svg",
};
export const defaultWebsiteMenu = [
  { label: "Home", href: "/" },
  { label: "Newsletter", href: "/newsletter" },
  { label: "About", href: "/about" },
];
export const defaultWebsiteVideos = [
  {
    id: "sample-video",
    title: "Your video title",
    thumbnail: "/editor/landscape.svg",
    url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    date: "",
    duration: "",
  },
];
export const fallbackArticleLayout: Data<DefaultComponents, WebsiteRoot> = {
  root: { props: { title: "Article", background: "#FFFFFF", contentWidth: 1120, gutter: 24 } },
  content: [
    {
      type: "SitePart",
      props: { id: "article-header", name: "Global header", part: "header", style: {} },
    },
    {
      type: "ArticleTitle",
      props: { id: "article-title", name: "Article title", style: { padding: 24, fontSize: 36 } },
    },
    {
      type: "ArticleBody",
      props: { id: "article-body", name: "Article body", style: { padding: 24 } },
    },
    {
      type: "SitePart",
      props: { id: "article-footer", name: "Global footer", part: "footer", style: {} },
    },
  ],
};
