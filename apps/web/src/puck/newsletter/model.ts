import type { Data, RichText, Slot } from "@puckeditor/core";
import type { BlockStyle } from "@/components/editor/mock-data";
import type { SocialDisplay, SocialIconTone, SocialProfiles } from "./social-links";
import type { ColumnLayout } from "../shared/columns";

import type { EmailWidgetType } from "./widgets";
import type { EmailAppearance } from "./email-appearance";
import type { EmailMasthead } from "./masthead";

type Shared = { name: string; style: BlockStyle };
export type EmailBannerStyle = import("../shared/padding").PaddingStyle & Partial<Pick<BlockStyle,
  "borderColor" | "borderWidth" | "borderTopWidth" | "borderRightWidth" | "borderBottomWidth" | "borderLeftWidth" | "radius"
>>;
export type NewsletterProps = Record<EmailWidgetType, Shared & { label?: string }> & {
  EmailSection: Shared & { content: Slot };
  EmailContainer: Shared & { content: Slot };
  EmailSpacer: Shared & { size: number };
  EmailHeading: Shared & { text: string; inlineContent?: { html: string } };
  EmailHeader: Shared & { text: RichText; masthead?: EmailMasthead };
  EmailText: Shared & { text: RichText; inlineContent?: { html: string } };
  EmailImage: Shared & {
    src: string;
    href?: string;
    crop?: import("../shared/image-crop").ImageCrop;
    masthead?: EmailMasthead;
    bannerStyle?: EmailBannerStyle;
  };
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
  layoutVersion?: 2;
  headerSectionId?: string;
  headerImageId?: string;
  showHeader?: boolean;
  canvasColor?: string;
  emailAppearance?: EmailAppearance;
  subjectOverride?: string;
  preheaderOverride?: string;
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
