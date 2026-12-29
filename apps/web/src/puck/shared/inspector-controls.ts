import type { BlockStyle } from "@/components/editor/mock-data";
import type { WebsiteBlockType, CarouselSettings } from "../website/model";
import type { NewsletterBlockType } from "../newsletter/model";

export type InspectorBlockType = WebsiteBlockType | NewsletterBlockType | "AccountPanel";
export type InspectorControl =
  | "text"
  | "headingLevel"
  | "imageSource"
  | "imageAlt"
  | "imageFit"
  | "button"
  | "unsubscribe"
  | "footerLogoWidth"
  | "footerInset"
  | "horizontalAlign"
  | "verticalAlign"
  | "width"
  | "height"
  | "fixedWidth"
  | "fixedHeight"
  | "padding"
  | "margin"
  | "direction"
  | "gap"
  | "columns"
  | "gridSpan"
  | "emailColumns"
  | "sharedWidth"
  | "outerGutter"
  | "maxWidth"
  | "minHeight"
  | "clip"
  | "position"
  | "positionOffsets"
  | "zIndex"
  | "motion"
  | "motionTiming"
  | "visibility"
  | "surface"
  | "typography"
  | "fluidText"
  | "effects"
  | "overlay"
  | "background"
  | "responsiveLayout"
  | "backgroundImage"
  | "border"
  | "radius";

const websiteBox = [
  "horizontalAlign",
  "verticalAlign",
  "width",
  "height",
  "padding",
  "margin",
  "maxWidth",
  "minHeight",
  "clip",
  "position",
  "motion",
  "visibility",
  "surface",
  "effects",
  "background",
  "border",
  "radius",
] as const;
const layout = ["direction", "gap", "sharedWidth", "outerGutter", "overlay"] as const;
const copy = ["text", "typography", "fluidText"] as const;
const emailBox = ["horizontalAlign", "padding", "background", "border", "radius"] as const;

/** Only controls consumed by each renderer belong here. Hidden values stay in the document. */
export const inspectorProfiles = {
  Section: [...websiteBox, ...layout, "responsiveLayout", "backgroundImage"],
  Container: [...websiteBox, ...layout, "gridSpan", "responsiveLayout", "backgroundImage"],
  ProcessSteps: [...websiteBox, "typography"],
  Testimonials: [...websiteBox],
  TeamCarousel: [...websiteBox],
  Form: [...websiteBox],
  AccountPanel: [...websiteBox, "typography"],
  CustomHtml: [...websiteBox],
  RichText: [...websiteBox, "typography", "fluidText"],
  Heading: [...websiteBox, ...copy, "headingLevel"],
  Text: [...websiteBox, ...copy],
  Divider: ["padding", "background", "typography"],
  Image: [...websiteBox, "imageSource", "imageAlt", "imageFit", "overlay"],
  Logo: [...websiteBox, "imageSource", "imageAlt"],
  Button: [...websiteBox, "button", "typography", "fluidText"],
  Account: [...websiteBox, "button", "typography", "fluidText"],
  Columns: [...websiteBox, "gap", "columns", "sharedWidth", "outerGutter", "overlay"],
  Menu: [...websiteBox, "typography"],
  SubscribeForm: [...websiteBox],
  Posts: [...websiteBox],
  Carousel: [...websiteBox],
  // Slide's slot does not consume direction, gap or grid columns.
  Slide: [...websiteBox, "overlay"],
  SocialLinks: [...websiteBox],
  // Edit the shared document for its appearance and sticky behaviour.
  SitePart: ["width", "height", "maxWidth", "minHeight", "margin", "horizontalAlign", "visibility"],
  ArticleTitle: [...websiteBox, "typography", "fluidText"],
  ArticleMeta: [...websiteBox, "typography"],
  ArticleCover: [...websiteBox, "imageFit"],
  ArticleBody: [...websiteBox],
  ArticleBreadcrumbs: [...websiteBox, "typography"],
  ArticleExcerpt: [...websiteBox, "typography", "fluidText"],
  ArticleAuthors: [...websiteBox, "typography"],
  ArticleShare: [...websiteBox],
  ArticleByline: [...websiteBox, "gap"],
  EmailSection: ["padding", "background", "border", "radius", "footerInset"],
  EmailContainer: ["padding", "background", "border", "radius"],
  EmailHeading: [...emailBox, "text", "typography"],
  EmailSpacer: ["background"],
  EmailPostTitle: [...emailBox, "typography"],
  EmailExcerpt: [...emailBox, "typography"],
  EmailAuthors: [...emailBox, "typography"],
  EmailDate: [...emailBox, "typography"],
  EmailReadingTime: [...emailBox, "typography"],
  EmailCategories: [...emailBox, "typography"],
  EmailCover: [...emailBox, "width"],
  EmailReadOnline: [...emailBox, "typography"],
  EmailPublicationLogo: [...emailBox, "width"],
  EmailPublicationName: [...emailBox, "typography"],
  EmailAddress: [...emailBox, "typography"],
  EmailUnsubscribe: [...emailBox, "typography"],
  EmailCopyright: [...emailBox, "typography"],
  EmailBrand: [...emailBox, "typography"],
  EmailHeader: [...emailBox, "text", "typography"],
  EmailText: [...emailBox, "text", "typography"],
  EmailImage: [...emailBox, "width", "imageSource", "imageAlt"],
  EmailButton: [...emailBox, "width", "button", "typography"],
  EmailDivider: ["padding", "background", "typography"],
  EmailFooter: [...emailBox, "text", "typography", "unsubscribe", "footerLogoWidth", "footerInset"],
  EmailSocialLinks: ["horizontalAlign", "padding", "gap", "typography"],
  EmailColumns: [
    "padding",
    "background",
    "border",
    "radius",
    "gap",
    "verticalAlign",
    "emailColumns",
  ],
  EmailArticleBody: [...emailBox],
} as const satisfies Record<InspectorBlockType, readonly InspectorControl[]>;

export function inspectorControls(type: string, style: Partial<BlockStyle>) {
  const controls = new Set<InspectorControl>(
    Object.hasOwn(inspectorProfiles, type) ? inspectorProfiles[type as InspectorBlockType] : [],
  );
  if ((type === "Section" || type === "Container") && style.direction === "Grid")
    controls.add("columns");
  if (controls.has("width")) {
    // Earlier drafts could enable these on any website block. Keep a way to turn them off.
    if (!type.startsWith("Email")) {
      if (style.contentWidth) controls.add("sharedWidth");
      if (style.outerGutter) controls.add("outerGutter");
    }
    if (style.contentWidth || style.outerGutter) controls.delete("width");
    else if (style.widthMode === "Fixed") controls.add("fixedWidth");
  }
  if (style.contentWidth) controls.delete("maxWidth");
  if (controls.has("height") && style.heightMode === "Fixed") controls.add("fixedHeight");
  if (controls.has("position") && style.position !== "static") {
    controls.add("positionOffsets");
    controls.add("zIndex");
  }
  if (controls.has("motion") && style.animation && style.animation !== "none")
    controls.add("motionTiming");
  return controls;
}

/** Puck resolves these fields without deleting settings when their controls disappear. */
export function carouselFieldVisible(key: string, source: string) {
  return key === "query" || key === "dataSource"
    ? source === "posts"
    : key === "videos"
      ? source === "videos"
      : key === "content"
        ? source === "custom"
        : true;
}
export function carouselSettingVisible(key: string, source: string, settings: CarouselSettings) {
  const arc = source === "posts" && settings.layout === "arc";
  if (key === "articleCard") return source === "posts" && !arc;
  if (key === "interval") return settings.autoplay;
  const centeredCustom = source === "custom" && settings.layout === "center";
  if (key === "infinite") return centeredCustom;
  if (key === "loop") return !centeredCustom || !settings.infinite;
  if (key === "startingSlide") return source === "custom" || arc;
  if (key === "arrowPlacement") return settings.arrows && !arc;
  if (arc && ["visible", "mobileVisible", "gap", "slideAlignment"].includes(key)) return false;
  if (key === "cardRadius" && source === "custom") return false;
  if (settings.layout === "center" && key === "visible") return false;
  if (settings.layout === "center" && source === "custom" && key === "mobileVisible") return false;
  return true;
}
