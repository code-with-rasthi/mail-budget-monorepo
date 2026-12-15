import { defaultQuery } from "../../model.ts";
import { block as b, container, heading, pageRoot, section, sitePart, type TemplateDocument } from "./blocks.ts";

const hero = section(
  "logoipsum-article-hero",
  "Article hero",
  [
    container(
      "logoipsum-article-banner",
      "Article banner",
      [
        b("ArticleCover", "logoipsum-article-cover", "Article cover", {
          position: "absolute",
          top: "0px",
          left: "0px",
          heightMode: "Fill",
          fit: "Cover",
          opacity: 48,
        }),
        b("ArticleTitle", "logoipsum-article-title", "Article title", {
          position: "relative",
          zIndex: 1,
          maxWidth: 600,
          fontSize: 65,
          lineHeight: 1.08,
          letterSpacing: -2.8,
          color: "#FFFFFF",
          responsive: {
            tablet: { fontSize: 48, maxWidth: 495, letterSpacing: -1.8 },
            mobile: { fontSize: 36, letterSpacing: -1.2 },
          },
        }),
      ],
      {
        background: "#151C23",
        minHeight: 465,
        radius: 14,
        clip: true,
        paddingTop: 90,
        paddingRight: 48,
        paddingBottom: 138,
        paddingLeft: 148,
        responsive: {
          tablet: { minHeight: 352, paddingTop: 62, paddingBottom: 105, paddingLeft: 56 },
          mobile: { minHeight: 245, paddingTop: 45, paddingBottom: 42, paddingLeft: 22, paddingRight: 22 },
        },
      },
    ),
    container(
      "logoipsum-article-inset",
      "Article byline panel",
      [
        b("ArticleBreadcrumbs", "logoipsum-article-trail", "Article category trail",
          { cssClass: "logoipsum-article-trail", color: "#655653", fontSize: 12 },
          { showCategory: true, showTitle: false }),
        b("ArticleAuthors", "logoipsum-article-authors", "Article authors",
          { color: "#182A34", fontSize: 14 },
          { showImages: true, showDate: true, showReadingTime: true, avatarSize: 30 }),
      ],
      {
        background: "#FFFFFF",
        align: "right",
        widthMode: "Fixed",
        width: 490,
        radiusTopLeft: 14,
        gap: 11,
        marginTop: -108,
        zIndex: 2,
        padding: 30,
        responsive: {
          tablet: { width: 366, marginTop: -76, padding: 22 },
          mobile: { widthMode: "Fill", marginTop: 0, radiusTopLeft: 0, padding: 18 },
        },
      },
    ),
  ],
  { align: "center", outerGutter: true, maxWidth: 1440, gap: 0 },
);

const story = section(
  "logoipsum-article-content",
  "Article content",
  [
    container(
      "logoipsum-article-reading-column",
      "Reading column",
      [
        b("ArticleShare", "logoipsum-article-sharing", "Share article", {
          cssClass: "logoipsum-article-sharing",
          widthMode: "Hug",
          position: "absolute",
          top: "8px",
          left: "-66px",
          responsive: {
            tablet: { position: "relative", top: "0px", left: "0px" },
            mobile: { position: "relative", top: "0px", left: "0px" },
          },
        }, { showX: true, showLinkedIn: true, showFacebook: true }),
        b("ArticleBody", "logoipsum-article-body", "Article body"),
      ],
      { maxWidth: 760, align: "center", gap: 22 },
    ),
  ],
  {
    align: "center",
    maxWidth: 1440,
    paddingTop: 45,
    paddingBottom: 54,
    paddingLeft: 88,
    paddingRight: 88,
    responsive: {
      tablet: { paddingTop: 34, paddingLeft: 34, paddingRight: 34 },
      mobile: { paddingTop: 8, paddingBottom: 30, paddingLeft: 16, paddingRight: 16 },
    },
  },
);

const related = section(
  "logoipsum-article-related",
  "Related posts",
  [
    heading("logoipsum-article-related-title", "Related posts", {
      color: "#061B29",
      fontSize: 34,
      responsive: { mobile: { fontSize: 28 } },
    }),
    b("Posts", "logoipsum-article-related-posts", "Related articles", {}, {
      dataSource: "publication",
      query: { ...defaultQuery, source: "related", count: 3 },
      layout: "grid",
      showMeta: true,
      cardRadius: 6,
    }),
  ],
  {
    align: "center",
    maxWidth: 1440,
    gap: 24,
    paddingTop: 22,
    paddingBottom: 62,
    paddingLeft: 48,
    paddingRight: 48,
    responsive: {
      tablet: { paddingLeft: 32, paddingRight: 32 },
      mobile: { paddingLeft: 22, paddingRight: 22, paddingBottom: 42 },
    },
  },
);

const articleCss = `
.logoipsum-article-trail nav li:last-child {
  flex: 0 1 auto;
}
.logoipsum-article-sharing nav {
  flex-direction: column;
  gap: 8px;
}
.logoipsum-article-sharing nav a {
  background: white;
  border: 1px solid #d7c9c6;
  color: #742d2c;
}
.logoipsum-article-sharing nav a:hover {
  background: #f6eeeb;
}
@container (max-width: 850px) {
  .logoipsum-article-sharing nav {
    flex-direction: row;
  }
}
`;

export const logoipsumArticle: TemplateDocument = {
  root: { props: { ...pageRoot("Article"), customCss: articleCss } },
  content: [
    sitePart("header", "logoipsum-article-header"),
    hero,
    story,
    related,
    sitePart("footer", "logoipsum-article-footer"),
  ],
};

// Used only to recognize copies of the original, untouched draft layout.
export const legacyLogoipsumArticle: TemplateDocument = {
  root: { props: pageRoot("Article") },
  content: [
    sitePart("header", "logoipsum-article-header"),
    section(
      "logoipsum-article-content",
      "Article content",
      [
        b("ArticleTitle", "logoipsum-article-title", "Article title", {
          fontSize: 48,
          weight: "Medium",
          lineHeight: 1.1,
          responsive: { mobile: { fontSize: 32 } },
        }),
        b("ArticleExcerpt", "logoipsum-article-excerpt", "Article excerpt", {
          color: "#6A7588",
          fontSize: 18,
        }),
        b(
          "ArticleAuthors",
          "logoipsum-article-authors",
          "Article authors",
          {},
          { showImages: true, showDate: true, showReadingTime: true, avatarSize: 32 },
        ),
        b("ArticleBody", "logoipsum-article-body", "Article body"),
      ],
      { maxWidth: 800, align: "center", padding: 32, gap: 28 },
    ),
    sitePart("footer", "logoipsum-article-footer"),
  ],
};
