import type { Data, ComponentData } from "@puckeditor/core";
import { websiteStyle, type WebsiteBlockType, type WebsiteRoot } from "../../model";
const block = (
  type: WebsiteBlockType,
  id: string,
  extra: Record<string, unknown> = {},
  style = {},
) =>
  ({
    type,
    props: { id, name: id, style: websiteStyle(type, { ...style, styleVersion: 1 }), ...extra },
  }) as ComponentData;
/** One article layout, independent of article records and customer copies. */
export const legacyCloudlineArticle: Data<
  Record<string, Record<string, unknown>>,
  Partial<WebsiteRoot>
> = {
  root: {
    props: {
      title: "Article template",
      background: "#FFFFFF",
      contentWidth: 1120,
      gutter: 24,
    },
  },
  content: [
    block(
      "SitePart",
      "article-header",
      { name: "Global header", part: "header" },
      { paddingTop: 16, paddingBottom: 16 },
    ),
    block(
      "Section",
      "article-section",
      {
        name: "Article section",
        content: [
          block(
            "Container",
            "article-container",
            {
              name: "Article content",
              content: [
                block(
                  "ArticleMeta",
                  "article-meta",
                  { name: "Article metadata" },
                  { fontSize: 13, color: "#647A93" },
                ),
                block(
                  "ArticleTitle",
                  "article-title",
                  { name: "Article title" },
                  {
                    fontSize: 46,
                    minFontSize: 28,
                    fluidText: true,
                    lineHeight: 1.15,
                    weight: "Bold",
                  },
                ),
                block("ArticleCover", "article-cover", { name: "Article cover" }, { radius: 16 }),
                block("ArticleBody", "article-body", { name: "Article body" }),
              ],
            },
            { maxWidth: 800, align: "center", gap: 24 },
          ),
        ],
      },
      { padding: 24, paddingTop: 64, paddingBottom: 80 },
    ),
    block("SitePart", "article-footer", {
      name: "Global footer",
      part: "footer",
    }),
  ],
};
export const cloudlineArticle = structuredClone(legacyCloudlineArticle);
const articleSectionContent = cloudlineArticle.content[1].props.content as ComponentData[];
articleSectionContent[0].props.content = [
  block(
    "ArticleBreadcrumbs",
    "article-breadcrumbs",
    { name: "Article breadcrumbs", showCategory: true, showTitle: true },
    { fontSize: 12, color: "#71839D" },
  ),
  block(
    "ArticleTitle",
    "article-title",
    { name: "Article title" },
    {
      fontSize: 36,
      minFontSize: 28,
      fluidText: true,
      lineHeight: 1.2,
      weight: "Bold",
      color: "#080A0D",
    },
  ),
  block(
    "ArticleExcerpt",
    "article-excerpt",
    { name: "Article excerpt" },
    { fontSize: 17, lineHeight: 1.5, color: "#344054" },
  ),
  block(
    "ArticleByline",
    "article-byline",
    {
      name: "Authors and sharing",
      content: [
        block(
          "ArticleAuthors",
          "article-authors",
          {
            name: "Article authors",
            showImages: true,
            showDate: true,
            showReadingTime: false,
            avatarSize: 32,
          },
          { fontSize: 13, color: "#0B2854", widthMode: "Hug" },
        ),
        block(
          "ArticleShare",
          "article-share",
          {
            name: "Article sharing",
            showX: true,
            showLinkedIn: true,
            showFacebook: true,
          },
          { widthMode: "Hug", align: "right" },
        ),
      ],
    },
    { gap: 20 },
  ),
  block("ArticleCover", "article-cover", { name: "Article cover" }, { radius: 16, marginTop: 12 }),
  block("ArticleBody", "article-body", { name: "Article body" }),
];
