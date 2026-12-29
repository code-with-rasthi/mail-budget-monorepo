import type { WebsiteTemplate } from "../template-model";
import {
  assets, band, block, cards, footer, gradient, grid, group, h3, header, hero, homeHero, intro,
  link, navy, page, photo, posts, section, signupBand, signupTheme, text, title, white, wrap,
} from "./blocks.ts";
import { about, advertise } from "./marketing.ts";
import { privacy, terms } from "./policies.ts";

const topicCards = [
  ["Art & Design", assets.art, "Artist working with a warm-toned palette"],
  ["Technology & Future", assets.technology, "Microchip on a circuit board"],
  ["Lifestyle & Culture", assets.lifestyle, "Reader among plants"],
  ["Creativity & Design", assets.creativity, "Creative materials spread out on a table"],
];

const home = page("home", "Home", "/", [
  homeHero,
  band("featured", "Featured stories", [
    intro("featured-heading", "Featured stories worth reading.", "Explore our selection of insightful articles, original ideas, and perspectives on the topics that matter."),
    posts("featured-posts", 3, "featured"),
    link("featured-link", "Explore all articles", "/newsletter", "newsletter", { align: "center" }),
  ]),
  band("topics", "Topics", [
    intro("topics-heading", "Find stories that match\nyour interests.", "Explore articles and insights across a range of topics, from creative ideas to global developments."),
    group("topics-grid", "Topics", topicCards.map(([name, src, alt], i) => group("topic-" + i, name, [
      photo("topic-image-" + i, src, alt, "square", { radius: 10 }),
      group("topic-content-" + i, name, [
        h3("topic-title-" + i, name), text("topic-copy-" + i, "Explore emerging trends, bold ideas, and the evolving world of business."),
      ], { gap: 10 }),
    ], { ...grid(2, 28), cssClass: "veeera-topic" })), grid(2, 46)),
    link("topics-link", "Browse all topics", "/newsletter", "newsletter", { align: "center" }),
  ], { paddingTop: 70 }),
  band("latest", "Latest news", [
    group("latest-intro", "Latest news introduction", [
      title("latest-title", "Stay updated with the\nlatest news.", { color: white }),
      group("latest-action", "Latest news link", [
        text("latest-copy", "Discover recent developments, emerging trends, and important conversations from around the world.", { color: "#C0CBDA" }),
        link("latest-link", "View All News", "/newsletter", "newsletter", { color: white, borderColor: "#BCC9D9" }),
      ]),
    ], grid(2)),
    posts("latest-posts", 5, "latest", "veeera-cards veeera-cards-dark"),
  ], { background: navy, color: white }),
  band("benefits", "What you’ll get", [
    intro("benefits-heading", "What you'll get.", "Receive carefully selected content that keeps you informed, introduces new ideas, and offers valuable perspectives on the world around you."),
    cards("benefit-cards", [
      ["▤", "Original Stories", "Discover engaging articles that explore important topics with depth and clarity."],
      ["♧", "Latest Updates", "Stay informed about emerging trends and developments across different industries."],
      ["▣", "Valuable Insights", "Gain practical knowledge and fresh perspectives that add value to your everyday life."],
    ]),
  ]),
  band("publication", "About the publication", [group("publication-row", "Publication story", [
    photo("publication-photo", assets.publication, "Hikers walk through a green hillside", "square"),
    group("publication-copy", "About the publication", [
      title("publication-title", "About the Publication"),
      text("publication-intro", "We believe the most interesting stories exist beyond the obvious. Our publication brings together independent voices, compelling ideas, and considered perspectives on the things that shape our world.", { fontSize: 18 }),
      text("publication-mission", "Through thoughtful storytelling and a commitment to substance, we create space for meaningful conversations and new ways of thinking.", { fontSize: 18 }),
      link("publication-link", "More About Us", "/about", "about"),
    ]),
  ], { ...grid(2, 66), alignItems: "center" })], { paddingTop: 54 }),
], true);

const archive = page("newsletter", "Newsletter", "/newsletter", [
  hero("archive", "Every issue, in one place.", "Browse past issues by topic, or search for a story you loved.", [],
    { paddingBottom: 188, responsive: { mobile: { paddingTop: 55, paddingBottom: 132 } } }),
  band("archive-grid", "Newsletter archive", [posts("archive", 18, "latest", "veeera-archive", true)],
    { paddingTop: 80, paddingBottom: 112, responsive: { mobile: { paddingTop: 52, paddingBottom: 56 } } }),
], true);

const article = page("article", "Article", "/articles", [
  section("article-hero", "Article heading", [wrap("article-heading", [
    block("ArticleBreadcrumbs", "article-breadcrumbs", "Article breadcrumbs", { color: "#C0CBDA", align: "center", fontSize: 14, cssClass: "veeera-breadcrumbs" },
      { archivePage: "newsletter", showCategory: true, showTitle: false }),
    block("ArticleTitle", "article-title", "Article title", { color: white, align: "center", fontSize: 64, minFontSize: 35, fluidText: true, lineHeight: 1.1, letterSpacing: -2.4, weight: "Semibold" }),
    block("ArticleExcerpt", "article-excerpt", "Article description", { color: "#C0CBDA", align: "center", fontSize: 20, lineHeight: 1.45 }),
    block("ArticleAuthors", "article-byline", "Article byline", { color: "#C0CBDA", fontSize: 14, align: "center", widthMode: "Hug" },
      { showImages: false, showDate: true, showReadingTime: true, avatarSize: 32 }),
  ], { maxWidth: 780, gap: 24, cssClass: "veeera-hero-content" })], {
    ...gradient, paddingTop: 40, paddingBottom: 78,
  }),
  section("article-content", "Article content", [wrap("article-reading", [
    block("ArticleCover", "article-cover", "Article lead image", { radius: 14, fit: "Cover" }),
    block("ArticleBody", "article-body", "Article body", { fontSize: 18, lineHeight: 1.65 }),
  ], { maxWidth: 728, gap: 54 })], { paddingTop: 40, paddingBottom: 60 }),
  band("related", "Keep reading", [
    group("related-heading", "Related stories", [
      title("related-title", "Keep reading."),
      link("related-link", "View all stories", "/newsletter", "newsletter"),
    ], { ...grid(2), alignItems: "center" }),
    posts("related-posts", 3, "related"),
  ], { paddingTop: 48 }),
], true);

export const veeeraTemplate: WebsiteTemplate = {
  id: "veeera", version: 1, name: "Veeera", tone: "editorial",
  description: "A blue editorial website with a newsletter archive, stories, and an advertiser kit.",
  previewHref: "/templates/veeera",
  pages: [home, archive, about, advertise, privacy, terms],
  layouts: [page("blank", "Blank page", "/", []), home, archive, about, advertise, privacy, terms],
  parts: { header, footer }, articleTemplate: article.data,
  presets: [{ id: "hero", name: "Veeera signup hero", blocks: [homeHero] }],
  sections: [{ id: "signup", name: "Photo signup band", category: "CTA", description: "An editable signup form next to a full-bleed photograph.", preview: assets.signup, blocks: [signupBand] }],
  assets: Object.entries(assets).map(([id, src]) => ({ id, name: id.replace(/([A-Z])/g, " $1"), src })),
  blockDefaults: { Logo: { src: assets.wordmark }, Posts: { dataSource: "shared-demo", cardAppearance: "editorial" }, SubscribeForm: { theme: signupTheme, showIcon: false } },
};
