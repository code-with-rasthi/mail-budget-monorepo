import type { ArticleDocument } from "../../content/model";
import type { EmailFooterPublication } from "./footer";
import { EMAIL_FOOTER_BRAND } from "./footer.ts";
import { withArticleAuthors } from "../../content/authors.ts";
import { newsletterColumnSlots } from "../../content/columns.ts";

export const postWidgets = {
  EmailPostTitle: "Post title",
  EmailExcerpt: "Excerpt",
  EmailAuthors: "Authors",
  EmailDate: "Publish date",
  EmailReadingTime: "Reading time",
  EmailCategories: "Categories",
  EmailCover: "Cover image",
  EmailReadOnline: "Read online",
};
export const publicationWidgets = {
  EmailPublicationLogo: "Publication logo",
  EmailPublicationName: "Publication name",
  EmailAddress: "Mailing address",
  EmailUnsubscribe: "Unsubscribe",
  EmailCopyright: "Copyright",
  EmailBrand: "Powered by",
};
export const widgetNames = { ...postWidgets, ...publicationWidgets };
export type EmailWidgetType = keyof typeof widgetNames;
export const widgetTypes = Object.keys(widgetNames) as EmailWidgetType[];
export const isEmailWidget = (type: string): type is EmailWidgetType => Object.hasOwn(widgetNames, type);
export const isDynamicImage = (type: string) => type === "EmailCover" || type === "EmailPublicationLogo";
export const EMAIL_CHILD_TYPES = [
  "EmailContainer", "EmailText", "EmailHeading", "EmailImage", "EmailButton", "EmailDivider",
  "EmailSpacer", "EmailSocialLinks", ...widgetTypes,
];
export const EMAIL_SECTION_TYPES = [...EMAIL_CHILD_TYPES, "EmailColumns"];

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

/** Values stay bound to the current post and publication, never copied into a template. */
export function widgetValue(
  type: EmailWidgetType,
  article?: ArticleDocument,
  publication?: EmailFooterPublication,
  label?: string,
  unsubscribeUrl = "{{unsubscribe_url}}",
): { text: string; src?: string; href?: string; authors?: ArticleDocument["authors"] } {
  const published = article?.publicationDate === undefined ? article?.publishedAt : article.publicationDate;
  const date = published && Number.isFinite(Date.parse(published)) ? new Date(published) : undefined;
  const name = publication?.name.trim() ?? "";
  switch (type) {
    case "EmailPostTitle": return { text: article?.title.trim() ?? "" };
    case "EmailExcerpt": return { text: article?.excerpt.trim() ?? "" };
    case "EmailDate": return { text: date ? dateFormat.format(date) : "" };
    case "EmailReadingTime": return { text: article && article.readingMinutes > 0 ? article.readingMinutes + " min read" : "" };
    case "EmailAuthors": {
      const byline = article && withArticleAuthors(article);
      return { text: byline?.author ?? "", authors: byline?.authors };
    }
    case "EmailCategories": return { text: (article?.categories?.map((c) => c.name) ?? article?.categoryNames ?? [article?.category]).filter(Boolean).join(", ") };
    case "EmailCover": return { text: article?.title ?? "", src: article?.image ?? "" };
    case "EmailReadOnline": return { text: label?.trim() || "Read online", href: article?.publicHref ?? "" };
    case "EmailPublicationLogo": return { text: name, src: publication?.logoUrl ?? "" };
    case "EmailPublicationName": return { text: name };
    case "EmailAddress": return { text: publication?.mailingAddress?.trim() ?? "" };
    case "EmailUnsubscribe": return { text: label?.trim() || "Unsubscribe", href: unsubscribeUrl };
    case "EmailCopyright": return { text: name ? "© " + (date ?? new Date()).getUTCFullYear() + " " + name : "" };
    case "EmailBrand": return { text: EMAIL_FOOTER_BRAND };
  }
}

/** Inspect only slots that actually render. Inactive columns must not satisfy the check. */
export function hasUnsubscribe(items: unknown): boolean {
  return Array.isArray(items) && items.some(({ type, props }) => {
    if (type === "EmailFooter" || type === "EmailUnsubscribe") return true;
    if (type === "EmailSection" || type === "EmailContainer") return hasUnsubscribe(props.content);
    return type === "EmailColumns" && newsletterColumnSlots(props).some((key) => hasUnsubscribe(props[key]));
  });
}
