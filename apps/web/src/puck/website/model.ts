import type { CSSProperties } from "react";
import type { Slot, RichText } from "@puckeditor/core";
import { defaultBlockStyle, type BlockStyle, type BlockKind } from "@/components/editor/mock-data";
import type { PostQuery } from "./queries";
import { backgroundStyle } from "./background";
import { paddingStyles } from "../shared/padding";
import { marginStyles } from "../shared/margin";
import type { ArchiveSettings } from "./archive";
import type { FormField, FormTheme, ProcessOptions, ProcessStep } from "./builder-model";
import type { Testimonial, TestimonialTheme } from "./testimonials-model";

type SharedProps = { name: string; style: BlockStyle; anchor?: string };
export type WebsiteProps = {
  Testimonials: SharedProps & {
    items: Testimonial[];
    theme: TestimonialTheme;
    settings: Omit<CarouselSettings, "layout" | "cardRadius">;
  };
  ProcessSteps: SharedProps & { steps: ProcessStep[]; options: ProcessOptions };
  Form: SharedProps & {
    fields: FormField[];
    layout: "stacked" | "two-column";
    theme: FormTheme;
    submitLabel: string;
  };
  CustomHtml: SharedProps & {
    html: string;
    css: string;
    frameHeight: number;
    mobileHeight: number;
  };
  RichText: SharedProps & { html: RichText; accentColor: string };
  ArticleTitle: SharedProps;
  ArticleMeta: SharedProps;
  ArticleCover: SharedProps;
  ArticleBody: SharedProps;
  ArticleBreadcrumbs: SharedProps & {
    showCategory: boolean;
    showTitle: boolean;
  };
  ArticleExcerpt: SharedProps;
  ArticleAuthors: SharedProps & {
    showImages: boolean;
    showDate: boolean;
    showReadingTime: boolean;
    avatarSize: number;
  };
  ArticleShare: SharedProps & {
    showX: boolean;
    showLinkedIn: boolean;
    showFacebook: boolean;
  };
  ArticleByline: SharedProps & { content: Slot };
  Section: SharedProps & { content: Slot };
  Container: SharedProps & { content: Slot };
  Heading: SharedProps & { text: RichText; level: "h1" | "h2" | "h3" };
  Text: SharedProps & { text: RichText };
  Image: SharedProps & { src: string };
  Logo: SharedProps & { src: string; href: string };
  Button: SharedProps & { pageId?: string; newTab?: boolean };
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
    layout: "lead-list" | "grid" | "list" | "alternating";
    dataSource?: "publication" | "placeholder";
    archive?: ArchiveSettings;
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
  fullHeight?: boolean;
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
    type: "ProcessSteps",
    kind: "section",
    name: "Steps",
    description: "Horizontal or timeline steps",
  },
  {
    type: "Testimonials",
    kind: "posts",
    name: "Testimonials",
    description: "Partner quotes with a shared carousel and card styling",
  },
  {
    type: "Form",
    kind: "form",
    name: "Form",
    description: "Editable fields, validation and a demo submission",
  },
  {
    type: "CustomHtml",
    kind: "section",
    name: "Custom HTML",
    description: "Isolated HTML/CSS/SVG without scripts",
  },
  {
    type: "RichText",
    kind: "text",
    name: "Formatted text",
    description: "Inline formatting and highlighted words",
  },
  {
    type: "ArticleBreadcrumbs",
    kind: "text",
    name: "Article breadcrumbs",
    description: "Publication, archive, category and article trail",
  },
  {
    type: "ArticleExcerpt",
    kind: "text",
    name: "Article excerpt",
    description: "Description from the current article",
  },
  {
    type: "ArticleAuthors",
    kind: "text",
    name: "Article authors",
    description: "Author profiles, avatars and publication date",
  },
  {
    type: "ArticleShare",
    kind: "button",
    name: "Article sharing",
    description: "Share the current article on social networks",
  },
  {
    type: "ArticleByline",
    kind: "section",
    name: "Article byline row",
    description: "Responsive row for authors and sharing",
    slots: ["content"],
  },
  {
    type: "ArticleTitle",
    kind: "text",
    name: "Article title",
    description: "Title from the current article",
  },
  {
    type: "ArticleMeta",
    kind: "text",
    name: "Article metadata",
    description: "Category, author, date and reading time",
  },
  {
    type: "ArticleCover",
    kind: "image",
    name: "Article cover",
    description: "Cover image from the current article",
  },
  {
    type: "ArticleBody",
    kind: "posts",
    name: "Article body",
    description: "The shared newsletter content rendered for the web",
  },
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
