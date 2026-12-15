import type { BlockStyle } from "../../../../components/editor/mock-data";
import { container, heading, section, text } from "./blocks.ts";

export const logoipsumHighlightsVersion = 4;
export const highlightCardClass = "logoipsum-highlight-card";

const ink = "#061B29";
const benefits = [
  {
    title: "Fresh Perspectives",
    description:
      "Discover new viewpoints and thought-provoking ideas that inspire curiosity and broaden your understanding.",
  },
  {
    title: "Thoughtful Stories",
    description: "Take a closer look at the people, places, and ideas shaping everyday life.",
  },
  {
    title: "Practical Insights",
    description:
      "Find useful ideas you can bring to your work, your reading, and your conversations.",
  },
  {
    title: "A Moment to Reflect",
    description:
      "Slow down with a short selection of stories and questions worth taking into the week.",
  },
];

export const highlightDividerGridStyle = {
  gap: 0,
  responsive: { tablet: { gap: 0 }, mobile: { gap: 0 } },
} satisfies Partial<BlockStyle>;

export const highlightGridStyle = {
  direction: "Grid",
  columns: 2,
  columnsTablet: 2,
  columnsMobile: 1,
  marginTop: 14,
  ...highlightDividerGridStyle,
} satisfies Partial<BlockStyle>;

export function highlightDividerStyle(index: number, count: number): Partial<BlockStyle> {
  const leftColumn = index % 2 === 0;
  return {
    borderColor: "#CBD1D4",
    borderWidth: 0,
    borderTopWidth: 0,
    borderRightWidth: leftColumn && index + 1 < count ? 1 : 0,
    borderBottomWidth: index + 2 < count ? 1 : 0,
    borderLeftWidth: 0,
    paddingLeft: leftColumn ? 0 : 24,
    paddingRight: leftColumn ? 24 : 0,
    responsive: {
      mobile: {
        borderRightWidth: 0,
        borderBottomWidth: index + 1 < count ? 1 : 0,
        paddingLeft: 0,
        paddingRight: 0,
      },
    },
  };
}

export function highlightCardStyle(index: number, count: number): Partial<BlockStyle> {
  const dividers = highlightDividerStyle(index, count);
  return {
    ...dividers,
    cssClass: highlightCardClass,
    direction: "Horizontal",
    contentAlign: "center",
    minHeight: 150,
    paddingTop: 22,
    paddingBottom: 22,
    gap: 18,
    responsive: {
      tablet: { minHeight: 130, gap: 14 },
      mobile: {
        ...dividers.responsive?.mobile,
        direction: "Horizontal",
        minHeight: 112,
        paddingTop: 16,
        paddingBottom: 16,
        gap: 12,
      },
    },
  };
}

const highlightCards = benefits.map(({ title, description }, index) => {
  const id = "logoipsum-highlight-" + (index + 1);
  return container(
    id,
    title,
    [
      text(id + "-number", String(index + 1), {
        widthMode: "Fixed",
        width: 102,
        color: ink,
        fontSize: 76,
        lineHeight: 1,
        letterSpacing: -4,
        weight: "Medium",
        responsive: {
          tablet: { width: 65, fontSize: 59, letterSpacing: -3 },
          mobile: { width: 49, fontSize: 43, letterSpacing: -2 },
        },
      }),
      container(
        id + "-copy",
        title + " copy",
        [
          heading(
            id + "-title",
            title,
            {
              fontSize: 20,
              color: ink,
              letterSpacing: -0.4,
              weight: "Medium",
              responsive: { mobile: { fontSize: 18 } },
            },
            "h3",
          ),
          text(id + "-description", description, {
            fontSize: 14,
            color: "#33383A",
            lineHeight: 1.45,
          }),
        ],
        { gap: 8 },
      ),
    ],
    highlightCardStyle(index, benefits.length),
  );
});

export const logoipsumHighlights = section(
  "logoipsum-highlights",
  "More than just another email",
  [
    container(
      "logoipsum-highlights-content",
      "Highlights content",
      [
        text("logoipsum-highlights-label", "✱  What You’ll Get", {
          color: "#742D2C",
          fontSize: 14,
          weight: "Medium",
        }),
        heading("logoipsum-highlights-title", "More than just another email.", {
          color: ink,
          fontSize: 43,
          letterSpacing: -1.8,
          responsive: { tablet: { fontSize: 36 }, mobile: { fontSize: 31, letterSpacing: -1 } },
        }),
        text(
          "logoipsum-highlights-intro",
          "A thoughtful collection of stories, insights, and ideas designed to make every read worthwhile.",
          { fontSize: 14, color: "#33383A" },
        ),
        container(
          "logoipsum-highlights-grid",
          "Highlights grid",
          highlightCards,
          highlightGridStyle,
        ),
      ],
      { contentWidth: true, align: "center", gap: 14 },
    ),
  ],
  {
    paddingTop: 64,
    paddingBottom: 42,
    responsive: { tablet: { paddingTop: 50 }, mobile: { paddingTop: 38, paddingBottom: 24 } },
  },
);
