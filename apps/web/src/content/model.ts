import type { Data, RichText, Slot } from "@puckeditor/core";
import type { Article } from "../puck/website/queries";
import type { NewsletterData } from "../puck/newsletter/model";
import type { ColumnLayout } from "../puck/shared/columns";

export const BODY_FONTS = ["Arial", "Georgia", "Times New Roman"] as const;
export const DIVIDER_LABEL_LIMIT = 80;

export type BodyStyle = {
  font?: (typeof BODY_FONTS)[number];
  fontStyle?: "normal" | "italic";
  fontWeight?: 400 | 700;
  color: string;
  background: string;
  buttonFill?: string;
  buttonTextColor?: string;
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
export const BODY_HEADING_LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
export type BodyHeadingLevel = (typeof BODY_HEADING_LEVELS)[number];
export const BODY_HEADING_SIZES: Record<BodyHeadingLevel, number> = {
  h1: 32,
  h2: 24,
  h3: 20,
  h4: 16,
  h5: 14,
  h6: 12,
};

export function bodyHeadingLevel(value: unknown): BodyHeadingLevel {
  return BODY_HEADING_LEVELS.find((level) => level === value) ?? "h2";
}

type BodyHeadingStyle = Omit<BodyStyle, "fontSize"> & { fontSize?: number };

type Shared = { name: string; style: BodyStyle };
export type BodyProps = {
  BodyText: Shared & { html: RichText };
  BodyHeading: Omit<Shared, "style"> & { html: RichText; level: BodyHeadingLevel; style: BodyHeadingStyle };
  BodyList: Shared & { html: RichText };
  BodyImage: Shared & { src: string; alt: string };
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
};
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
