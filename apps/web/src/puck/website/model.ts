import type { CSSProperties } from "react";
import type { Slot, RichText } from "@puckeditor/core";
import { defaultBlockStyle, type BlockStyle, type BlockKind } from "@/components/editor/mock-data";
import type { PostQuery } from "./queries";
import { backgroundStyle } from "./background";
import { paddingStyles } from "../shared/padding";
import { marginStyles } from "../shared/margin";

type SharedProps = { name: string; style: BlockStyle; anchor?: string };
export type WebsiteProps = {
  Section: SharedProps & { content: Slot };
  Container: SharedProps & { content: Slot };
  Heading: SharedProps & { text: RichText; level: "h1" | "h2" | "h3" };
  Text: SharedProps & { text: RichText };
  Image: SharedProps & { src: string };
  Logo: SharedProps & { src: string; href: string };
  Button: SharedProps;
  Columns: SharedProps & { content: Slot };
  Menu: SharedProps & {
    items: { label: string; href: string; pageId?: string }[];
    layout: "horizontal" | "vertical";
  };
  SubscribeForm: SharedProps & {
    placeholder: string;
    label: string;
    compact: boolean;
    icon?: string;
  };
  Posts: SharedProps & {
    query: PostQuery;
    layout: "lead-list" | "grid" | "list";
    showMeta: boolean;
    cardRadius: number;
  };
  Carousel: SharedProps & {
    source: "posts" | "videos" | "custom";
    query: PostQuery;
    videos: VideoItem[];
    content: Slot;
    settings: CarouselSettings;
  };
  Slide: SharedProps & { content: Slot };
  SocialLinks: SharedProps & {
    items: { label: string; icon: string; href: string }[];
  };
  SitePart: SharedProps & { part: "header" | "footer" };
};
export type WebsiteRoot = {
  title: string;
  contentWidth: number;
  gutter: number;
  background: string;
  partOnly?: boolean;
};
export type WebsiteBlockType = keyof WebsiteProps;
export type VideoItem = {
  title: string;
  thumbnail: string;
  url: string;
  date: string;
  duration: string;
};
export type CarouselSettings = {
  layout: "center" | "equal";
  autoplay: boolean;
  interval: number;
  transition: number;
  loop: boolean;
  visible: number;
  mobileVisible: number;
  gap: number;
  cardRadius: number;
  arrows: boolean;
  dots: boolean;
};
export const defaultQuery: PostQuery = {
  source: "latest",
  count: 4,
  order: "newest",
  category: "",
  ids: [],
};
export const defaultCarousel: CarouselSettings = {
  layout: "equal",
  autoplay: false,
  interval: 5000,
  transition: 400,
  loop: true,
  visible: 3,
  mobileVisible: 1,
  gap: 22,
  cardRadius: 10,
  arrows: true,
  dots: false,
};
export const WEBSITE_BLOCKS: {
  type: WebsiteBlockType;
  kind: BlockKind;
  name: string;
  description: string;
  slots?: string[];
}[] = [
  {
    type: "Section",
    kind: "section",
    name: "Section",
    description: "A full-width section",
    slots: ["content"],
  },
  {
    type: "Container",
    kind: "section",
    name: "Container",
    description: "Align content to the shared site width",
    slots: ["content"],
  },
  {
    type: "Heading",
    kind: "text",
    name: "Heading",
    description: "Introduce an idea",
  },
  { type: "Text", kind: "text", name: "Text", description: "Tell your story" },
  {
    type: "Image",
    kind: "image",
    name: "Image",
    description: "Content or positioned decorative images",
  },
  {
    type: "Logo",
    kind: "image",
    name: "Logo",
    description: "Your publication identity",
  },
  {
    type: "Button",
    kind: "button",
    name: "Button",
    description: "A clear next step",
  },
  {
    type: "Columns",
    kind: "columns",
    name: "Columns",
    description: "A responsive column layout",
    slots: ["content"],
  },
  {
    type: "Menu",
    kind: "text",
    name: "Menu",
    description: "Editable navigation links",
  },
  {
    type: "SubscribeForm",
    kind: "form",
    name: "Subscribe form",
    description: "An email form with a demo response",
  },
  {
    type: "Posts",
    kind: "posts",
    name: "Posts",
    description: "Query articles and choose their layout",
  },
  {
    type: "Carousel",
    kind: "posts",
    name: "Carousel",
    description: "Posts, YouTube videos, or custom slides",
    slots: ["content"],
  },
  {
    type: "Slide",
    kind: "section",
    name: "Slide",
    description: "A custom carousel item",
    slots: ["content"],
  },
  {
    type: "SocialLinks",
    kind: "button",
    name: "Social links",
    description: "Icon links for your publication",
  },
  {
    type: "SitePart",
    kind: "section",
    name: "Shared site part",
    description: "Reference the site's global header or footer",
  },
];
export function websiteStyle(type: WebsiteBlockType, patch: Partial<BlockStyle> = {}): BlockStyle {
  const kind = WEBSITE_BLOCKS.find((block) => block.type === type)!.kind;
  return {
    ...defaultBlockStyle({ id: "", name: type, kind }),
    widthMode: "Fill",
    heightMode: "Hug",
    color: "#071C4D",
    font: "Geist",
    fontSize: 17,
    background: "transparent",
    padding: 0,
    ...patch,
  };
}
export function boxStyle(value: BlockStyle): CSSProperties {
  const weights: Record<string, number> = {
    Regular: 400,
    Medium: 500,
    Semibold: 600,
    Bold: 700,
  };
  const shadows: Record<string, string> = {
    None: "none",
    Soft: "0 3px 12px #1520380d",
    Medium: "0 8px 25px #1520381c",
    Strong: "0 12px 35px #15203830",
  };
  return {
    width: value.contentWidth
      ? "calc(100cqw - clamp(var(--site-gutter, 24px), 8cqw, 100px) * 2)"
      : value.outerGutter
        ? "calc(100% - var(--site-gutter, 24px) * 2)"
        : value.widthMode === "Fill"
          ? "100%"
          : value.widthMode === "Hug"
            ? "fit-content"
            : `min(100%, ${value.width}px)`,
    maxWidth: value.contentWidth ? "var(--site-content-width, 1120px)" : value.maxWidth || "100%",
    height:
      value.heightMode === "Fill" ? "100%" : value.heightMode === "Hug" ? "auto" : value.height,
    minHeight: value.minHeight,
    ...paddingStyles(value),
    boxSizing: "border-box",
    position: value.position || "relative",
    top: value.top || undefined,
    right: value.right || undefined,
    bottom: value.bottom || undefined,
    left: value.left || undefined,
    zIndex: value.zIndex,
    ...marginStyles(value),
    color: value.color,
    ...backgroundStyle(value),
    backdropFilter: value.blur ? `blur(${value.blur}px)` : undefined,
    fontFamily:
      value.font === "Geist" || value.font === "Inter"
        ? "var(--font-geist-sans), Arial, sans-serif"
        : value.font,
    fontWeight: weights[value.weight],
    fontSize: value.fluidText
      ? `clamp(${Math.min(value.minFontSize || 24, value.fontSize)}px, ${value.fontSize / 12.8}cqw, ${value.fontSize}px)`
      : `${value.fontSize}${value.fontUnit.toLowerCase()}`,
    letterSpacing: value.letterSpacing,
    lineHeight: value.lineHeight,
    textAlign: value.align as CSSProperties["textAlign"],
    border: `${value.borderWidth}px solid ${value.borderColor}`,
    borderTopLeftRadius: value.radiusTopLeft ?? value.radius,
    borderTopRightRadius: value.radiusTopRight ?? value.radius,
    borderBottomLeftRadius: value.radiusBottomLeft ?? value.radius,
    borderBottomRightRadius: value.radiusBottomRight ?? value.radius,
    boxShadow: shadows[value.shadow],
    opacity: value.opacity / 100,
    display: "flex",
    flexDirection: "column",
    justifyContent:
      value.verticalAlign === "middle"
        ? "center"
        : value.verticalAlign === "bottom"
          ? "flex-end"
          : "flex-start",
    overflow: value.clip ? "clip" : undefined,
  };
}
