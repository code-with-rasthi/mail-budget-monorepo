import type { Data, RichText, Slot } from "@puckeditor/core";
import type { Article } from "../puck/website/queries";
import type { NewsletterData } from "../puck/newsletter/model";

export type BodyStyle = {
  color: string;
  background: string;
  fontSize: number;
  lineHeight: number;
  padding: number;
  gap: number;
  radius: number;
  align: "left" | "center" | "right";
};
type Shared = { name: string; style: BodyStyle };
export type BodyProps = {
  BodyText: Shared & { html: RichText };
  BodyHeading: Shared & { html: RichText; level: "h2" | "h3" };
  BodyImage: Shared & { src: string; alt: string };
  BodyButton: Shared & { label: string; href: string };
  BodyDivider: Shared;
  BodyColumns: Shared & { left: Slot; right: Slot };
  BodyContainer: Shared & { content: Slot };
};
export type BodyData = Data<BodyProps>;
export type AuthorProfile = {
  id: string;
  publicationId: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  userId?: string;
};
export type ArticleDocument = Article & {
  authorIds?: string[];
  /** Public profile snapshot; access roles never belong in a post. */
  authors?: AuthorProfile[];
  slug: string;
  excerpt: string;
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
  "BodyImage",
  "BodyButton",
  "BodyDivider",
  "BodyColumns",
  "BodyContainer",
] as const;
export const defaultBodyStyle: BodyStyle = {
  color: "#243247",
  background: "#FFFFFF",
  fontSize: 18,
  lineHeight: 1.7,
  padding: 12,
  gap: 24,
  radius: 8,
  align: "left",
};
