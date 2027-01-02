import { asset, centered, columns, copy, heading, hero, landscape, page, photo, pill, posts, section, signup, stack, white } from "./blocks.ts";
import { defaultQuery } from "../../model.ts";

const benefits = [
  ["Original Stories", "Discover engaging articles that explore important topics with depth and clarity.", "stories", "center 68%"],
  ["Latest Updates", "Stay informed about emerging trends and developments across different industries.", "updates", "center 47%"],
  ["Valuable Insights", "Gain practical knowledge and fresh perspectives that add value to your everyday life.", "insights", "center 55%"],
  ["Curated Content", "Save time with carefully selected stories and information worth your attention.", "curated", "center 38%"],
  ["Diverse Perspectives", "Explore viewpoints and discover ideas that broaden your understanding of the world.", "perspectives", "center 52%"],
] as const;

const benefitCards = benefits.map(([title, detail, image, position], i) =>
  stack(`benefit-${i}`, title, [
    heading(`benefit-name-${i}`, title, { fontSize: 28, minFontSize: 22, color: white }, "h3"),
    copy(`benefit-copy-${i}`, detail, { color: white, fontSize: 16, maxWidth: 555 }),
  ], { ...landscape(asset(image), position), cssClass: "noma-benefit", align: "left", gap: 10, padding: 28,
    radius: 12, clip: true, minHeight: 510, verticalAlign: "bottom",
    responsive: { tablet: { minHeight: i < 2 ? 360 : 310, padding: 23 }, mobile: { minHeight: 260, padding: 20 } },
  }),
);

export const home = page("home", "Home", "/", [
  hero("home", "Redefine curiosity", "Discover original stories, fresh perspectives, and meaningful insights on the world around you.",
    asset("home"), "center 65%", signup("hero-signup", true)),
  section("featured", "Featured stories", [
    centered("featured-intro", "Featured stories worth reading.", "Explore our selection of insightful articles, original ideas, and perspectives on the topics that matter."),
    posts("featured-posts", { layout: "lead-list", query: { ...defaultQuery, source: "featured", count: 4 } }),
    pill("all-featured", "View all articles", "/newsletter", "newsletter", false, {
      position: "absolute", bottom: "193px", left: "52.64%",
      responsive: { tablet: { position: "relative", bottom: "auto", left: "auto" },
        mobile: { position: "relative", bottom: "auto", left: "auto" } },
    }),
  ], { minHeight: 1216, responsive: { tablet: { minHeight: 0 }, mobile: { minHeight: 0 } } }),
  section("topics", "Explore topics", [
    columns("topics-heading", [
      heading("topics-title", "Find stories that match your interests.", { maxWidth: 567 }),
      copy("topics-detail", "Explore articles and insights across a range of topics, from creative ideas to global developments.",
        { maxWidth: 425, align: "right", responsive: { mobile: { align: "left" } } }),
    ], [64, 36], { alignItems: "end" }),
    columns("topic-columns", [
      photo("topics-photo", asset("topics"), "Two people collaborating across a table", 444),
      stack("topic-links", "Topics", [
        stack("topic-active", "Featured topic", [
          pill("topic-first", "Art & Design", "/newsletter#archive", "newsletter", false,
            { cssClass: "noma-topic-active", fontSize: 46, borderWidth: 0, padding: 0 }),
          copy("topic-description", "Discover creative ideas and contemporary design.", { paddingLeft: 78, fontSize: 16,
            responsive: { mobile: { paddingLeft: 0 } } }),
        ], { gap: 6 }),
        ...["Business", "Technology", "Culture", "Lifestyle"].map((topic) =>
          pill(`topic-${topic.toLowerCase()}`, topic, "/newsletter#archive", "newsletter", false, {
            color: "#585951", fontSize: 46, weight: "Regular", borderWidth: 0,
            paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0,
            responsive: { mobile: { fontSize: 28 } },
          })),
      ], { gap: 16, responsive: { mobile: { gap: 10 } } }),
    ], [52, 48], { gap: 64 }),
  ]),
  section("benefits", "What you’ll get", [
    centered("benefits-intro", "What you'll get.", "Receive carefully selected content that keeps you informed, introduces new ideas, and offers valuable perspectives on the world around you."),
    stack("benefit-grid", "Reader benefits", [
      columns("benefits-top", benefitCards.slice(0, 2)),
      columns("benefits-bottom", benefitCards.slice(2), [33.34, 33.33, 33.33], {}, [33.34, 33.33, 33.33]),
    ], { gap: 32 }),
  ]),
  section("latest", "Latest news", [
    columns("latest-heading", [
      stack("latest-intro", "Latest news introduction", [
        heading("latest-title", "Stay updated with the latest news.", { maxWidth: 567 }),
        copy("latest-detail", "Discover recent developments, emerging trends, and important conversations from around the world."),
      ]),
      pill("all-news", "View All News", "/newsletter", "newsletter", false, { align: "right", responsive: { mobile: { align: "left" } } }),
    ], [76, 24], { alignItems: "end", cssClass: "noma-latest-heading" }),
    posts("latest-posts", { layout: "list", query: { ...defaultQuery, count: 4 } }),
  ], { gap: 48 }),
  section("independent", "About Noma", [
    columns("independent-columns", [
      photo("independent-photo", asset("footer"), "A mountain valley rising through mist", 590),
      stack("independent-copy", "Independent journalism", [
        heading("independent-title", "Independent journalism for curious minds.", { maxWidth: 567 }),
        copy("independent-intro", "Noma is an independent publication dedicated to sharing original stories, valuable insights, and meaningful perspectives. We cover a range of topics to help our readers stay informed, discover new ideas, and see the world differently."),
        copy("independent-focus", "Our focus is on delivering quality content that is relevant, accessible, and worth your time."),
        copy("independent-features", "Independent perspectives\nQuality editorial content\nThoughtful storytelling", { lineHeight: 1.7 }),
        pill("more-about", "More About Us", "/about", "about"),
      ], { gap: 24 }),
    ], [37, 63], { gap: 72, alignItems: "center" }),
  ]),
]);
