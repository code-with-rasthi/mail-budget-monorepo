import type { Data, RichText, Slot } from "@puckeditor/core";
import type { BlockStyle } from "@/components/editor/mock-data";

type Shared = { name: string; style: BlockStyle };
export type NewsletterProps = {
  EmailHeader: Shared & { text: RichText };
  EmailText: Shared & { text: RichText };
  EmailImage: Shared & { src: string };
  EmailButton: Shared;
  EmailDivider: Shared;
  EmailFooter: Shared & {
    text: RichText;
    unsubscribeLabel: string;
    unsubscribeUrl: string;
  };
  EmailColumns: Shared & { left: Slot; right: Slot };
  EmailArticleBody: Shared & { showTitle: boolean; showMeta: boolean };
};
export type NewsletterBlockType = keyof NewsletterProps;
export type ArticleHeaderField =
  | "headerText"
  | "title"
  | "subtitle"
  | "readingTime"
  | "date"
  | "authors"
  | "cover"
  | "readOnline";
export type ArticleHeaderVisibility = Record<ArticleHeaderField, boolean>;
export type ArticleHeaderFieldStyle = Partial<Pick<BlockStyle,
  "font" | "fontSize" | "weight" | "color" | "lineHeight" | "letterSpacing" | "align" | "width" | "radius"
>>;
export type ArticleHeaderStyles = Partial<Record<ArticleHeaderField, ArticleHeaderFieldStyle>>;

export type EmailHeaderImage = { src: string; alt: string };

export type EmailDetails = {
  articleHeaderImage?: EmailHeaderImage;
  articleHeader?: Partial<ArticleHeaderVisibility>;
  articleHeaderStyles?: ArticleHeaderStyles;
  subject: string;
  preheader: string;
  title?: string;
};
export type NewsletterData = Data<NewsletterProps, EmailDetails>;
export type ExportIssue = { blockId: string; message: string };
