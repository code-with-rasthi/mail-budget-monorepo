import type { MenuTheme, SubscribeTheme, SubscribeLayout } from "./widget-style";
import type { Slot } from "@puckeditor/core";
import { defaultBlockStyle, type BlockStyle, type BlockKind } from "../../components/editor/mock-data.ts";
import type { PostQuery } from "./queries";
import type { ArticleDataSource } from "./article-source";
import type { ButtonIconName } from "./button-icons";
import type { ButtonIconStyle, ButtonHoverStyle } from "./button-style";
import type { ArchiveSettings } from "./archive";
import type {
  FormField,
  FormMode,
  FormStep,
  FormTheme,
  ProcessOptions,
  ProcessStep,
} from "./builder-model";
import type { Testimonial, TestimonialTheme } from "./testimonials-model";
import type { FormAppearance } from "./form-appearance";
import type { ArticleBodyLayout } from "../../content/web-body";
import type { ColumnLayout } from "../shared/columns";
import type { HeadingLevel } from "../shared/heading-levels";
import type { ImageCrop } from "../shared/image-crop";
import type { FormCompletion } from "./form-completion";
import type { SiteFont } from "./site-appearance";

type SharedProps = { name: string; style: BlockStyle; anchor?: string };
export type EmailFormStyle = {
  theme?: Partial<SubscribeTheme>;
  layout?: SubscribeLayout;
  placeholder: string;
  label: string;
  compact: boolean;
  icon?: string;
  showIcon?: boolean;
  hover?: Partial<ButtonHoverStyle>;
  font?: SiteFont;
};

export type TeamMember = { name: string; role: string; image: string };
export type WebsiteProps = {
  TeamCarousel: SharedProps & { items: TeamMember[]; startingMember: number };
  Testimonials: SharedProps & {
    items: Testimonial[];
    theme: TestimonialTheme;
    settings: Omit<CarouselSettings, "layout" | "cardRadius">;
  };
  ProcessSteps: SharedProps & { steps: ProcessStep[]; options: ProcessOptions };
  Form: SharedProps & FormAppearance & {
    fields: FormField[];
    formMode?: FormMode;
    formSteps?: FormStep[];
    layout: "stacked" | "two-column";
    theme: FormTheme;
    submitLabel: string;
    afterSubmit?: FormCompletion;
    hover?: Partial<ButtonHoverStyle>;
    font?: SiteFont;
  };
  CustomHtml: SharedProps & {
    html: string;
    css: string;
    frameHeight: number;
    mobileHeight: number;
  };
  RichText: SharedProps & { html: string; accentColor: string };
  ArticleTitle: SharedProps;
  ArticleMeta: SharedProps & { showCategory?: boolean; showDate?: boolean };
  ArticleCover: SharedProps;
  ArticleBody: SharedProps & { layout?: ArticleBodyLayout };
  ArticleBreadcrumbs: SharedProps & {
    archivePage?: "newsletter" | "journal";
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
  Heading: SharedProps & { text: string; inlineContent?: { html: string }; level: HeadingLevel };
  Text: SharedProps & { text: string; inlineContent?: { html: string }; accentColor?: string };
  Divider: SharedProps & { label?: string };
  Image: SharedProps & { src: string; href?: string; crop?: ImageCrop; loading?: "eager" | "lazy" };
  Logo: SharedProps & { src: string; href: string };
  Button: SharedProps & {
    pageId?: string;
    newTab?: boolean;
    icon?: ButtonIconName;
    iconStyle?: Partial<ButtonIconStyle>;
    hover?: Partial<ButtonHoverStyle>;
  };
  Account: Omit<WebsiteProps["Button"], "pageId" | "newTab"> & {
    signInLabel: string;
    accountLabel: string;
    iconOnly: boolean;
  };
  Columns: SharedProps & { content: Slot; columnLayout?: ColumnLayout };
  Menu: SharedProps & {
    theme?: Partial<MenuTheme>;
    items: { label: string; href: string; pageId?: string }[];
    layout: "horizontal" | "vertical";
  };
  SubscribeForm: SharedProps & EmailFormStyle & { afterSubmit?: FormCompletion };
  Posts: SharedProps & {
    query: PostQuery;
    layout: "lead-list" | "grid" | "list" | "alternating" | "archive-grid" | "image-reveal";
    cardAppearance?: "standard" | "editorial" | "overlay";
    dataSource?: ArticleDataSource;
    archive?: ArchiveSettings;
    showMeta: boolean;
    cardRadius: number;
  };
  Carousel: SharedProps & {
    source: "posts" | "videos" | "custom";
    dataSource?: ArticleDataSource;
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
  showHeader?: boolean;
  showFooter?: boolean;
  partOnly?: boolean;
  fullHeight?: boolean;
  customCss?: string;
  paywall?: import("./article-paywall").ArticlePaywall;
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
  layout: "center" | "equal" | "arc";
  articleCard?: "standard" | "image-reveal" | "editorial";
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
  infinite?: boolean;
  startingSlide?: number;
  slidesToMove?: number;
  slideAlignment?: "top" | "center" | "bottom";
  arrowPlacement?: "split" | "top-right";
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
  infinite: false,
  slidesToMove: 1,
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
    type: "TeamCarousel",
    kind: "posts",
    name: "Team carousel",
    description: "Team portraits with a larger featured member",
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
  { type: "Divider", kind: "divider", name: "Divider", description: "Separate sections with a line" },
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
    type: "Account",
    kind: "button",
    name: "Account",
    description: "Sign-in and My account link for subscribers",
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
    description: "Collect email sign-ups for your publication",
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
/** Article widgets show the article being read, so only the article layout offers them. */
export function offeredWebsiteBlocks<Block extends { type: string }>(blocks: Block[], target: string) {
  return target === "article-template" ? blocks : blocks.filter(({ type }) => !type.startsWith("Article"));
}
export function websiteStyle(type: WebsiteBlockType, patch: Partial<BlockStyle> = {}): BlockStyle {
  const kind = WEBSITE_BLOCKS.find((block) => block.type === type)!.kind;
  return {
    ...defaultBlockStyle({ id: "", name: type, kind }),
    styleVersion: 2,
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

export function accountWidgetProps(style: Partial<BlockStyle> = {}): WebsiteProps["Account"] {
  return {
    name: "Account",
    signInLabel: "Sign in",
    accountLabel: "My account",
    iconOnly: false,
    icon: "person",
    style: websiteStyle("Account", {
      widthMode: "Hug",
      padding: 8,
      fontSize: 14,
      weight: "Medium",
      color: "#17263D",
      radius: 6,
      ...style,
    }),
  };
}

export { boxStyle } from "./box-style.ts";
