import { block, container, heading, section, text } from "./blocks.ts";

export const logoipsumGoodReads = section(
  "logoipsum-good-reads",
  "Good reads worth your time",
  [
    container(
      "logoipsum-good-reads-content",
      "Latest news content",
      [
        text("logoipsum-good-reads-label", "✱  Latest News Section", {
          align: "center",
          color: "#742D2C",
          fontSize: 14,
          weight: "Medium",
        }),
        heading("logoipsum-good-reads-title", "Good reads worth your time.", {
          align: "center",
          color: "#061B29",
          fontSize: 43,
          letterSpacing: -1.8,
          responsive: { tablet: { fontSize: 36 }, mobile: { fontSize: 31, letterSpacing: -1 } },
        }),
        text(
          "logoipsum-good-reads-intro",
          "Explore a selection of stories, ideas, and perspectives from our publication.",
          { align: "center", color: "#33383A", fontSize: 14 },
        ),
        block(
          "Posts",
          "logoipsum-good-reads-posts",
          "Latest articles",
          { align: "left", marginTop: 22, responsive: { mobile: { marginTop: 12 } } },
          {
            dataSource: "shared-demo",
            query: { source: "latest", count: 6, order: "newest", category: "", ids: [] },
            layout: "grid",
            showMeta: true,
            cardRadius: 6,
          },
        ),
      ],
      { contentWidth: true, gap: 14 },
    ),
  ],
  {
    outerGutter: true,
    background: "#F8F5F5",
    radius: 12,
    paddingTop: 56,
    paddingBottom: 56,
    responsive: {
      tablet: { paddingTop: 44, paddingBottom: 44 },
      mobile: { paddingTop: 36, paddingBottom: 36 },
    },
  },
);
