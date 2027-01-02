import { defaultArchive } from "../../archive.ts";
import { defaultCarousel, defaultQuery } from "../../model.ts";
import { asset, block, button, carousel, group, hero, intro, page, panel, posts, section, signup } from "./blocks.ts";

const browse = (id: string) => button(id, "Browse all stories", "/newsletter", "newsletter");
const featuredSettings = { ...defaultCarousel, layout: "center" as const, gap: 22, cardRadius: 12,
  slideAlignment: "top" as const, arrowPlacement: "split" as const };

export const homeHero = hero("home", "The sharper way to start your day",
  "Clear stories on technology, business and the way we work. One short email every morning, always free.", signup("hero-form"));

export const home = page("home", "Home", "/", [
  homeHero,
  panel("home", "Home stories", [
    section("fresh", "Fresh off the desk", [
      intro("fresh", "Fresh off the desk", "New stories on tech, business and work, ready with your morning coffee."),
      posts("fresh-posts", { layout: "lead-list" }), browse("fresh-all"),
    ]),
    section("longer-reads", "Worth a longer read", [
      intro("longer", "Worth a longer read", "Slower stories for a quiet lunch break or the train ride home."),
      carousel("long-carousel", "Longer reads", { query: { ...defaultQuery, source: "featured", count: 6 }, settings: featuredSettings }),
      browse("longer-all"),
    ], { paddingTop: 92, paddingBottom: 92 }),
    section("guides", "Guides", [
      intro("guides", "Guides", "Simple how-tos that help you plan, meet and write a little better."),
      carousel("guides-carousel", "Video guides", { source: "videos", videos: [
        { title: "Plan your whole week in 15 minutes with three sticky notes", date: "Sample guide", duration: "8:42", thumbnail: asset("guide-plan.jpg"), url: "" },
        { title: "How to run a client call that ends on time, every time", date: "Sample guide", duration: "12:05", thumbnail: asset("guide-call.jpg"), url: "" },
        { title: "Take better notes at work by writing down much less", date: "Sample guide", duration: "6:30", thumbnail: asset("guide-notes.jpg"), url: "" },
      ] }),
    ], { paddingBottom: 116 }),
  ]),
]);

export const newsletter = page("newsletter", "Newsletter", "/newsletter", [
  hero("archive", "Every issue, all in one place", "Catch up on the stories you missed. Pick a topic and enjoy a short read."),
  panel("archive", "Newsletter archive", [
    section("archive", "Article archive", [group("archive-grid", "Search and browse issues", [
      posts("archive-posts", { layout: "alternating", query: { ...defaultQuery, count: 18 },
        archive: { ...defaultArchive, initialCount: 10, batchSize: 5, gap: 22 } }),
    ], { cssClass: "daily-archive" })], { paddingTop: 38, paddingBottom: 96 }),
  ]),
]);

export const article = page("article", "Article", "/articles", [
  section("article", "Article", [
    group("article-intro", "Title and byline", [
      block("ArticleBreadcrumbs", "article-breadcrumbs", "Article breadcrumbs", { fontSize: 12 },
        { archivePage: "newsletter", showCategory: true, showTitle: true }),
      block("ArticleTitle", "article-title", "Article title", { fontSize: 42, minFontSize: 31, fluidText: true, weight: "Bold", lineHeight: 1.14, letterSpacing: -1.5 }),
      block("ArticleExcerpt", "article-excerpt", "Article summary", { fontSize: 18, color: "#566368" }),
      block("ArticleByline", "article-byline", "Authors and sharing", { gap: 12 }, { content: [
        block("ArticleAuthors", "article-authors", "Article authors", { fontSize: 13, widthMode: "Hug" },
          { showImages: true, showDate: true, showReadingTime: false, avatarSize: 28 }),
        block("ArticleShare", "article-share", "Article sharing", { widthMode: "Hug" },
          { showX: true, showLinkedIn: true, showFacebook: true }),
      ] }),
    ], { gap: 15 }),
    block("ArticleCover", "article-cover", "Article cover", { radius: 12 }),
    block("ArticleBody", "article-body", "Article content"),
  ], { cssClass: "daily-article", maxWidth: 728, gap: 24, paddingTop: 34, paddingBottom: 64 }),
  section("past-issues", "More from past issues", [
    intro("past", "More from past issues", "Missed a morning? Start with these."),
    carousel("past-carousel", "Related issues", { query: { ...defaultQuery, source: "related", count: 6 } }),
  ]),
]);
