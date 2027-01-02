import type { WebsiteTemplate } from "../template-model";
import { defaultArchive } from "../../archive.ts";
import { journiaAssets as a } from "./assets.ts";
import { defaultQuery } from "../../model.ts";
import { block, button, cards, dark, grid, group, heading, intro, page, paper, photo, posts, section, sectionHeading, signup, signupSection, text } from "./blocks.ts";
import { footer, header } from "./parts.ts";
import { about, advertise } from "./marketing.ts";
import { privacy, terms } from "./policies.ts";

const principles: [string, string, string?][] = [
  [
    "Fresh Perspectives",
    "New ways of thinking about the world and the ideas shaping it.",
    a.symbol,
  ],
  [
    "Informed Curiosity",
    "Relevant insights that keep you informed, engaged, and inspired.",
    a.symbol,
  ],
  [
    "Quality Storytelling",
    "Thoughtfully crafted stories that offer clarity, depth, and value.",
    a.symbol,
  ],
];
const homeHero = intro(
  "home-hero",
  "Ideas that shape\nour world.",
  "Bold ideas, compelling stories, and fresh perspectives on a world that never stands still.",
  [signup("home-signup")],
  { minHeight: 540, responsive: { mobile: { minHeight: 360, paddingTop: 52, paddingBottom: 52, paddingLeft: 22, paddingRight: 22 } } },
);
const featured = section("featured", "Featured articles", [
  group(
    "featured-heading",
    "Featured introduction",
    [
      group("featured-copy", "Featured copy", [
        heading("featured-title", "Featured articles"),
        text(
          "featured-description",
          "Stories that challenge convention, spark conversations, and offer something more.",
          { maxWidth: 430 },
        ),
      ]),
      button("view-all", "View all", "/newsletter", "newsletter", { cssClass: "journia-feature-link" }),
    ],
    { ...grid(), alignItems: "end" },
  ),
  posts("featured-articles", "grid", 3, { query: { ...defaultQuery, count: 3, source: "featured" } }),
]);
const aboutHome = section("about-us", "About Us", [
  sectionHeading(
    "about-heading",
    "About Us",
    "We believe great stories have the power to inspire, inform, and change the way we see the world.",
  ),
  cards("principles", principles),
]);
const latest = section(
  "latest",
  "Latest articles",
  [
    group(
      "latest-columns",
      "Latest stories",
      [
        group("latest-intro", "Latest introduction", [
          heading("latest-title", "Latest articles", { color: "#FFFFFF" }),
          text(
            "latest-copy",
            "Stories that challenge convention, spark conversations, and offer something more.",
            { color: "#D7E1E7" },
          ),
          button("latest-link", "Explore all", "/newsletter", "newsletter", { color: "#FFFFFF" }),
        ]),
        posts("latest-stories", "grid", 4, { cardAppearance: "editorial" }, { cssClass: "journia-latest" }),
      ],
      { ...grid(), cssClass: "journia-latest-columns" },
    ),
  ],
  dark,
);
const benefits = section("what-you-get", "What you will get", [
  sectionHeading(
    "benefit-heading",
    "What you will get",
    "Stories that challenge convention, spark conversations, and offer something more.",
  ),
  group(
    "benefit-cards",
    "Reader benefits",
    [
      [
        "Independent Thinking",
        "Fresh perspectives that challenge the familiar and encourage you to see things differently.",
        a.independent,
        "Woman resting her chin on her hand",
      ],
      [
        "Curated Insights",
        "Carefully selected stories, ideas, and perspectives, thoughtfully delivered.",
        a.insights,
        "Colleagues listening to a presentation around a table",
      ],
      [
        "Considered Content",
        "Meaningful stories with substance, purpose, and an independent voice.",
        a.content,
        "Woman outdoors in warm evening light",
      ],
    ].map(([name, detail, image, alt], i) =>
      group("benefit-" + i, name, [
        photo("benefit-image-" + i, image, alt),
        heading("benefit-title-" + i, name, { fontSize: 25, minFontSize: 23 }, "h3"),
        text("benefit-detail-" + i, detail),
      ]),
    ),
    grid(3),
  ),
]);
const categories = section("categories", "Explore our Categories", [
  sectionHeading(
    "category-heading",
    "Explore our Categories",
    "Explore stories, perspectives, and ideas across the topics that matter most.",
  ),
  ...[
    [
      ["Technology", "Thoughtful tools for everyday life.", a.technology],
      ["Business", "Ideas that move work forward.", a.business],
      ["Lifestyle", "Space for a more considered life.", a.lifestyle],
    ],
    [
      ["Design", "Creativity, spaces, and useful objects.", a.design],
      ["Travel", "New places and unexpected perspectives.", a.travel],
      ["Culture", "Stories and connections that shape us.", a.culture],
    ],
  ].map((row, i) => cards("category-row-" + i, row as [string, string, string][], paper)),
  button("browse-articles", "Browse all articles", "/newsletter", "newsletter", {
    align: "center",
  }),
]);
const home = page("home", "Home", "/", [
  homeHero,
  featured,
  aboutHome,
  latest,
  benefits,
  categories,
]);
const newsletter = page("newsletter", "Newsletter", "/newsletter", [
  intro(
    "newsletter-hero",
    "The Journia library.",
    "Good stories, all in one place. Find a fresh perspective at your own pace.",
    [],
    { paddingBottom: 157, responsive: { mobile: { paddingTop: 48, paddingBottom: 115, paddingLeft: 22, paddingRight: 22 } } },
  ),
  section("archive", "Newsletter archive", [
    posts("archive-stories", "archive-grid", 18, {
      archive: {
        ...defaultArchive,
        initialCount: 9,
        batchSize: 9,
        showSearch: true,
        searchPlaceholder: "Find your next read…",
      },
    }, { cssClass: "journia-archive" }),
  ], { paddingTop: 24, responsive: { mobile: { paddingTop: 18 } } }),
]);

const article = page("article", "Article", "/articles", [
  section(
    "article-hero",
    "Article introduction",
    [
      block("ArticleCover", "article-cover", "Article cover", {
        position: "absolute", top: "0px", left: "0px",
        widthMode: "Fill", heightMode: "Fill", opacity: 46, radius: 14, cssClass: "journia-article-cover",
      }),
      block("ArticleTitle", "article-title", "Article title", {
        color: "#FFFFFF",
        align: "center",
        fontSize: 64, fluidText: true, lineHeight: 1.12, letterSpacing: -2,
        minFontSize: 35,
        maxWidth: 800,
        zIndex: 1,
      }),
      block("ArticleExcerpt", "article-excerpt", "Article description", {
        color: "#FFFFFF", align: "center", maxWidth: 640, zIndex: 1, fontSize: 17,
      }),
      block("ArticleAuthors", "article-meta", "Article authors and date", {
        color: "#D5E0E7",
        cssClass: "journia-article-authors",
        align: "center",
        fontSize: 14,
        zIndex: 1,
        widthMode: "Hug",
      }, { showImages: true, showDate: true, showReadingTime: true, avatarSize: 32 }),
    ],
    { ...dark, minHeight: 550, alignItems: "center", verticalAlign: "middle", radius: 14, clip: true, outerGutter: true },
  ),
  section(
    "article-body",
    "Article body",
    [
      group("article-masthead", "Journia masthead", [
        heading("article-brand", "Journia", { color: "#FFFFFF", align: "center", fontSize: 42, minFontSize: 30 }),
      ], { ...dark, align: "center", padding: 40, radius: 10 }),
      block(
        "ArticleShare",
        "article-share",
        "Share article",
        {},
        { showX: true, showLinkedIn: true, showFacebook: false },
      ),
      block("ArticleBody", "article-copy", "Article content", { fontSize: 17, lineHeight: 1.65 }),
    ],
    { maxWidth: 840, alignItems: "stretch" },
  ),
  section("related", "Read next", [
    group("related-top", "Read next", [
      heading("related-heading", "Read next"),
      button("related-all", "View all", "/newsletter", "newsletter", { cssClass: "journia-feature-link" }),
    ], grid()),
    posts("related-posts", "grid", 3, {
      query: { source: "related", count: 3, order: "newest", category: "", ids: [] },
    }),
  ], { background: "#F5F2E9" }),
]);
const pages = [home, newsletter, about, advertise, privacy, terms];
export const journiaTemplate: WebsiteTemplate = {
  id: "journia",
  version: 1,
  name: "Journia",
  tone: "navy",
  description:
    "A navy-and-cream editorial website with a newsletter library and advertiser kit.",
  previewHref: "/templates/journia",
  pages,
  parts: { header, footer },
  articleTemplate: article.data,
  layouts: [
    { id: "blank", name: "Blank page", data: page("blank", "Blank page", "/", [], false).data },
    ...pages.map(({ id, name, data }) => ({ id, name, data })),
  ],
  presets: [],
  sections: [
    {
      id: "hero",
      name: "Journia signup hero",
      category: "Heroes",
      description: "A centered title, short introduction, and signup form.",
      preview: a.architecture,
      blocks: [homeHero],
    },
    {
      id: "benefits",
      name: "What you will get",
      category: "About",
      description: "Three image-led reader benefits.",
      preview: a.independent,
      blocks: [benefits],
    },
    {
      id: "signup",
      name: "Good stories signup",
      category: "CTA",
      description: "Newsletter signup and an architectural photo.",
      preview: a.architecture,
      blocks: [signupSection],
    },
  ],
  assets: Object.entries(a).map(([id, src]) => ({ id, src, name: id })),
  blockDefaults: { Posts: { dataSource: "shared-demo", layout: "grid", cardAppearance: "overlay" } },
};
