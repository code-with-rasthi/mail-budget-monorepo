import type { ArticleDocument } from "../../content/model";
import { withArticleAuthors } from "../../content/authors.ts";
import type { BlockStyle } from "../../components/editor/mock-data";
import type {
  ArticleHeaderField,
  ArticleHeaderStyles,
  ArticleHeaderVisibility,
  EmailHeaderImage,
  NewsletterData,
} from "./model";

export const ARTICLE_HEADER_FIELDS: { key: ArticleHeaderField; label: string }[] = [
  { key: "headerText", label: "Header text" },
  { key: "title", label: "Title" },
  { key: "subtitle", label: "Subtitle" },
  { key: "authors", label: "Authors" },
  { key: "date", label: "Date" },
  { key: "readingTime", label: "Reading time" },
  { key: "cover", label: "Header image" },
  { key: "readOnline", label: "Read online link" },
];
export const ARTICLE_HEADER_DETAILS = ["authors", "date", "readingTime"] as const;
export const SAMPLE_EMAIL_HEADER_IMAGE: EmailHeaderImage = {
  src: "/templates/logoipsum/newsletter/sample/email-header-banner.jpg",
  alt: "Sunlight on a dark modern building",
};

export function headerFieldUsesAlignment(field: ArticleHeaderField) {
  return field !== "authors" && field !== "date" && field !== "readingTime";
}

export function emailHeaderFieldStyle(
  field: ArticleHeaderField,
  parent?: Partial<BlockStyle>,
  styles?: ArticleHeaderStyles,
): Partial<BlockStyle> {
  const base = field === "headerText" ? parent : {
    font: parent?.font,
    ...(parent?.useEmailFont !== undefined && { useEmailFont: parent.useEmailFont }),
    color: parent?.color,
    align: parent?.align,
    fontSize: field === "title" ? 32 : field === "subtitle" ? 18 : 14,
    weight: field === "title" ? "Bold" : "Regular",
    lineHeight: 1.4,
    letterSpacing: 0,
    width: 600,
    radius: 0,
  };
  const custom = styles?.[field];
  return { ...base, ...custom, ...(custom?.font && { useEmailFont: false }) };
}

export function emailArticleSections(data: NewsletterData) {
  return {
    header: data.content.find((block) => block.type === "EmailHeader"),
    body: data.content.find((block) => block.type === "EmailArticleBody"),
    footer: data.content.find((block) => block.type === "EmailFooter"),
  };
}

export function emailArticleHeader(data: NewsletterData, imageOnly = false) {
  const { header, body } = emailArticleSections(data);
  const legacyByline = body?.props.showMeta !== false;
  const visibility: ArticleHeaderVisibility = {
    headerText: true,
    title: body?.props.showTitle !== false,
    subtitle: false,
    readingTime: legacyByline,
    date: false,
    authors: legacyByline,
    cover: false,
    readOnline: false,
    ...data.root.props?.articleHeader,
  };
  if (imageOnly) {
    for (const { key } of ARTICLE_HEADER_FIELDS) visibility[key] = key === "cover";
  }
  return {
    imageOnly,
    readOnlinePosition: data.root.props?.readOnlinePosition ?? "bottom",
    targetId: data.root.props?.layoutVersion === 2 ? undefined : imageOnly ? header?.props.id : body || data.root.props?.articleHeader ? (header ?? body)?.props.id : undefined,
    visibility,
    styles: data.root.props?.articleHeaderStyles,
    image: data.root.props?.articleHeaderImage ?? (imageOnly ? { src: "", alt: "" } : undefined),
  };
}

export function newPostEmailLayout(data: NewsletterData): NewsletterData {
  const { body } = emailArticleSections(data);
  if (data.root.props?.layoutVersion === 2 || data.root.props?.articleHeader || !body) return data;
  return {
    ...data,
    root: {
      ...data.root,
      props: {
        subject: "",
        preheader: "",
        ...data.root.props,
        articleHeader: { subtitle: body.props.showTitle !== false, date: true, readingTime: false },
        articleHeaderImage: data.root.props?.articleHeaderImage ?? { src: "", alt: "" },
      },
    },
  };
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

export function emailHeaderFields(
  article: ArticleDocument,
  visibility: ArticleHeaderVisibility,
  image?: EmailHeaderImage,
) {
  const date = article.publicationDate === undefined ? article.publishedAt : article.publicationDate;
  const byline = visibility.authors ? withArticleAuthors(article) : undefined;
  return {
    title: visibility.title ? article.title.trim() : "",
    subtitle: visibility.subtitle ? article.excerpt.trim() : "",
    authors: byline?.author ?? "",
    avatars: byline?.authors ?? [],
    date: visibility.date && date && Number.isFinite(Date.parse(date)) ? dateFormat.format(new Date(date)) : "",
    readingTime: visibility.readingTime && article.readingMinutes > 0 ? article.readingMinutes + " min read" : "",
    // Older drafts used the post cover as their email image until an email image was set.
    cover: visibility.cover ? image ?? { src: article.image, alt: article.title } : undefined,
    publicHref: visibility.readOnline ? article.publicHref : undefined,
  };
}
