import type { Data, Slot } from "@puckeditor/core";
import type { Article } from "../puck/website/queries";
import type { BlockStyle } from "../components/editor/mock-data";
import type { NewsletterData } from "../puck/newsletter/model";
import type { ColumnLayout } from "../puck/shared/columns";
import { HEADING_LEVELS, isHeadingLevel, type HeadingLevel } from "../puck/shared/heading-levels.ts";
import type { ImageCrop } from "../puck/shared/image-crop";
import type { ResponsiveStyle } from "../puck/shared/responsive-style";
import type { DividerStyle } from "../puck/shared/divider";
import type { PaddingStyle } from "../puck/shared/padding";

export const BODY_FONTS = ["Arial", "Georgia", "Times New Roman"] as const;
export { DIVIDER_LABEL_LIMIT } from "../puck/shared/divider.ts";

export type BodyStyle = DividerStyle & PaddingStyle & {
  font?: (typeof BODY_FONTS)[number];
  fontStyle?: "normal" | "italic";
  fontWeight?: 400 | 700;
  color: string;
  background: string;
  buttonFill?: string;
  buttonTextColor?: string;
  /** The box of a Button. Not in posts from before the shared Button panel, so never fill it in. */
  button?: Partial<BlockStyle>;
  gradientTo?: string;
  gradientAngle?: number;
  borderColor?: string;
  borderWidth?: number;
  fontSize: number;
  lineHeight: number;
  padding: number;
  gap: number;
  radius: number;
  align: "left" | "center" | "right";
};
export const BODY_HEADING_LEVELS = HEADING_LEVELS;
export type BodyHeadingLevel = HeadingLevel;
export const BODY_HEADING_SIZES: Record<BodyHeadingLevel, number> = {
  h1: 32,
  h2: 24,
  h3: 20,
  h4: 16,
  h5: 14,
  h6: 12,
};

export function bodyHeadingLevel(value: unknown): BodyHeadingLevel {
  return isHeadingLevel(value) ? value : "h2";
}

type BodyHeadingStyle = Omit<BodyStyle, "fontSize"> & { fontSize?: number };

type Shared = { name: string; style: BodyStyle };
export type PostImageFrame = ResponsiveStyle & {
  width?: number;
  height?: number;
  fit?: "Cover" | "Contain" | "Original";
  opacity?: number;
  shadow?: "None" | "Soft" | "Medium" | "Strong";
};

export type BodyProps = {
  BodyText: Shared & { html: string };
  BodyHeading: Omit<Shared, "style"> & { html: string; level: BodyHeadingLevel; style: BodyHeadingStyle };
  BodyList: Shared & { html: string };
  BodyImage: Shared & {
    src: string; alt: string; href?: string; crop?: ImageCrop;
    emailWidth?: number;
    webFrame?: PostImageFrame;
  };
  BodyVideo: Shared & { url: string; thumbnail: string; title: string };
  BodyButton: Shared & { label: string; href: string };
  BodyDivider: Shared & { label?: string };
  BodyColumns: Shared & {
    left: Slot; right: Slot; third?: Slot; fourth?: Slot;
    columnLayout?: ColumnLayout; stackOnMobile?: boolean;
  };
  BodyContainer: Shared & { content: Slot };
};
export type BodyData = Data<BodyProps>;
export type AuthorProfile = {
  id: string;
  publicationId: string;
  displayName: string;
  avatarUrl: string;
  avatarAssetId?: string | null;
  bio: string;
  userId?: string;
  /** False when the signed-in person may credit this author but not change the profile. */
  editable?: boolean;
};
export type PostCategory = { id: string; name: string };
export type ArticleDocument = Article & {
  authorIds?: string[];
  /** Public profile snapshot; access roles never belong in a post. */
  authors?: AuthorProfile[];
  slug: string;
  excerpt: string;
  categories?: PostCategory[];
  categoryNames?: string[];
  publicationDate?: string | null;
  publicHref?: string;
  emailSubject: string;
  emailPreheader: string;
  body: BodyData;
  emailTemplate?: NewsletterData;
  templateId?: string;
  templateName?: string;
  /** Where the post goes when published (API posts only; local drafts leave these out). */
  publishOnWeb?: boolean;
  sendEmail?: boolean;
  /** Who can read it on the website (API posts only). */
  webAccess?: import("./post-access").PostAccess;
};

export { postEmailFields } from "../puck/newsletter/email-envelope.ts";

export type ArticleRecord = {
  id: string;
  draft: ArticleDocument;
  published?: ArticleDocument;
  placeholder: boolean;
};
export type NewsletterDesign = {
  name: string;
  body: BodyData;
  email: NewsletterData;
};
export type SavedNewsletterTemplate = NewsletterDesign & {
  id: string;
  draft?: NewsletterDesign;
};
export type ContentLibrary = {
  version: 1;
  brandingRevision?: 1;
  authors?: AuthorProfile[];
  records: ArticleRecord[];
  templates?: SavedNewsletterTemplate[];
  activeNewsletter?: string;
};
export const CONTENT_KEY = "budgetly:content:flywill:v1";
export const BODY_TYPES = [
  "BodyText",
  "BodyHeading",
  "BodyList",
  "BodyImage",
  "BodyVideo",
  "BodyButton",
  "BodyDivider",
  "BodyColumns",
  "BodyContainer",
] as const;
export const defaultBodyHeadingStyle: BodyHeadingStyle = {
  color: "#243247",
  background: "#FFFFFF",
  lineHeight: 1.7,
  padding: 12,
  gap: 24,
  radius: 8,
  align: "left",
};
export const defaultBodyStyle: BodyStyle = { ...defaultBodyHeadingStyle, fontSize: 16 };
