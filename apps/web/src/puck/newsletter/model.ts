import type { Data, RichText, Slot } from "@puckeditor/core";
import type { BlockStyle } from "@/components/editor/mock-data";
import type { SocialDisplay, SocialIconTone, SocialProfiles } from "./social-links";
import type { ColumnLayout } from "../shared/columns";

type Shared = { name: string; style: BlockStyle };
export type NewsletterProps = {
  EmailHeader: Shared & { text: RichText };
  EmailText: Shared & { text: RichText; inlineContent?: { html: RichText } };
  EmailImage: Shared & { src: string };
  EmailButton: Shared;
  EmailDivider: Shared & { label?: string };
  EmailFooter: Shared & {
    text: RichText;
    unsubscribeLabel: string;
    unsubscribeUrl: string;
    social?: Slot;
  };
  EmailColumns: Shared & {
    left: Slot; right: Slot; third?: Slot; fourth?: Slot;
    columnLayout?: ColumnLayout; leftWidth?: number; stackOnMobile?: boolean;
  };
  EmailSocialLinks: Shared & {
    profiles: SocialProfiles;
    display: SocialDisplay;
    iconTone: SocialIconTone;
    iconSize: number;
  };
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

export type ReadOnlinePosition = "top" | "bottom";

export type EmailDetails = {
  canvasColor?: string;
  readOnlinePosition?: ReadOnlinePosition;
  articleHeaderImage?: EmailHeaderImage;
  articleHeader?: Partial<ArticleHeaderVisibility>;
  articleHeaderStyles?: ArticleHeaderStyles;
  subject: string;
  preheader: string;
  title?: string;
};
export type NewsletterData = Data<NewsletterProps, EmailDetails>;
export type ExportIssue = { blockId: string; message: string };
