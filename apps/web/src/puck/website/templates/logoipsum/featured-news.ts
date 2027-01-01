import { block, container, heading, section, text } from "./blocks.ts";

export const logoipsumFeaturedNews = section(
  "logoipsum-featured-news",
  "Featured News",
  [
    container(
      "logoipsum-featured-news-content",
      "Featured news content",
      [
        text("logoipsum-featured-news-label", "✱  Featured News", {
          align: "center",
          color: "#742D2C",
          fontSize: 14,
          weight: "Medium",
        }),
        heading("logoipsum-featured-news-title", "Good reads worth your time.", {
          align: "center",
          color: "#061B29",
          fontSize: 43,
          letterSpacing: -1.8,
          responsive: { tablet: { fontSize: 36 }, mobile: { fontSize: 31, letterSpacing: -1 } },
        }),
        text(
          "logoipsum-featured-news-intro",
          "Explore a selection of stories, ideas, and perspectives from our publication.",
          { align: "center", color: "#33383A", fontSize: 14 },
        ),
        block(
          "Posts",
          "logoipsum-featured-news-posts",
          "Featured articles",
          { align: "left", marginTop: 24, responsive: { mobile: { marginTop: 12 } } },
          {
            dataSource: "shared-demo",
            query: { source: "featured", count: 4, order: "newest", category: "", ids: [] },
            layout: "lead-list",
            showMeta: true,
            cardRadius: 6,
          },
        ),
      ],
      { gap: 14 },
    ),
  ],
  {
    align: "center",
    maxWidth: 1440,
    paddingTop: 56,
    paddingBottom: 36,
    paddingLeft: 48,
    paddingRight: 48,
    responsive: {
      tablet: { paddingTop: 44, paddingBottom: 32, paddingLeft: 32, paddingRight: 32 },
      mobile: { paddingTop: 36, paddingBottom: 24, paddingLeft: 22, paddingRight: 22 },
    },
  },
);
