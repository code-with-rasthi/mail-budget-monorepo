import { defaultArchive } from "./archive";
import {
  defaultWebsiteMenu as defaultMenu,
  defaultWebsiteVideos as demoVideos,
  websiteAssets,
} from "./defaults";
import { defaultCarousel, defaultQuery, websiteStyle, type WebsiteProps } from "./model";

export const websiteBlockDefaults = {
  Section: {
    name: "Section",
    style: websiteStyle("Section", { padding: 32, gap: 18 }),
    content: [],
  },
  Container: {
    name: "Container",
    style: websiteStyle("Container", { contentWidth: true, gap: 18 }),
    content: [],
  },
  Heading: {
    name: "Heading",
    text: "A new idea starts here",
    level: "h2",
    style: websiteStyle("Heading", {
      fontSize: 36,
      weight: "Semibold",
      lineHeight: 1.2,
    }),
  },
  Text: {
    name: "Text",
    text: "Share a thought, tell a story, or give your readers something to look forward to.",
    style: websiteStyle("Text", { lineHeight: 1.7 }),
  },
  Image: {
    name: "Image",
    src: "/editor/landscape.svg",
    style: websiteStyle("Image", {
      heightMode: "Fixed",
      height: 220,
      radius: 12,
    }),
  },
  Logo: {
    name: "Logo",
    src: websiteAssets.logo,
    href: "#home",
    style: websiteStyle("Logo", {
      widthMode: "Fixed",
      width: 200,
      alt: "Your Publication",
    }),
  },
  Button: {
    name: "Button",
    pageId: "",
    newTab: false,
    style: websiteStyle("Button", {
      widthMode: "Hug",
      padding: 12,
      fontSize: 14,
      weight: "Medium",
      radius: 99,
      color: "#FFFFFF",
      background: "#2370D5",
      label: "Explore the latest",
      url: "#latest",
    }),
  },
  Columns: {
    name: "Columns",
    style: websiteStyle("Columns", { padding: 0, columns: 2, gap: 22 }),
    content: [],
  },
  Menu: {
    name: "Menu",
    layout: "horizontal",
    theme: {},
    items: defaultMenu,
    style: websiteStyle("Menu", { fontSize: 14, color: "#566B82" }),
  },
  SubscribeForm: {
    name: "Subscribe form",
    layout: "auto",
    placeholder: "Email address",
    label: "Subscribe",
    compact: false,
    theme: {},
    icon: websiteAssets.arrow,
    style: websiteStyle("SubscribeForm", {
      widthMode: "Fixed",
      width: 460,
      align: "center",
    }),
  },
  Posts: {
    name: "Posts",
    dataSource: "publication",
    archive: defaultArchive,
    query: defaultQuery,
    layout: "lead-list",
    showMeta: true,
    cardRadius: 12,
    style: websiteStyle("Posts"),
  },
  Carousel: {
    name: "Carousel",
    source: "posts",
    query: { ...defaultQuery, source: "featured", count: 6 },
    videos: demoVideos,
    settings: {
      ...defaultCarousel,
      startingSlide: 1,
      slideAlignment: "top",
      arrowPlacement: "split",
    },
    content: [],
    style: websiteStyle("Carousel"),
  },
  SocialLinks: {
    name: "Social links",
    items: [
      {
        label: "Instagram",
        icon: websiteAssets.instagram,
        href: "https://www.instagram.com/",
      },
      {
        label: "LinkedIn",
        icon: websiteAssets.linkedin,
        href: "https://www.linkedin.com/",
      },
      {
        label: "Facebook",
        icon: websiteAssets.facebook,
        href: "https://www.facebook.com/",
      },
    ],
    style: websiteStyle("SocialLinks", {
      widthMode: "Hug",
      align: "right",
    }),
  },
  SitePart: {
    name: "Shared header",
    part: "header",
    style: websiteStyle("SitePart"),
  },
} satisfies Partial<WebsiteProps>;
