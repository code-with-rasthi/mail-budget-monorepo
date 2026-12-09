import type { Article } from "./queries";

export const POST_PLACEHOLDER = "/templates/cloudline/articles/post-placeholder.svg";
const topics = ["AI news", "Tools", "Guides", "Research"];
const titles = [
  "A sample update from the world of AI",
  "An example newsletter story for your readers",
  "A placeholder look at a useful AI tool",
  "A dummy guide to exploring a new idea",
  "A sample research story to discover",
  "An example roundup of practical insights",
];
/** Kept separate from Home's fixture so previewing the archive cannot change Home's stories. */
export const placeholderArticles: Article[] = Array.from({ length: 18 }, (_, index) => ({
  id: `dummy-article-${index + 1}`,
  publicationId: "flywill",
  title: `Dummy article ${String(index + 1).padStart(2, "0")}: ${titles[index % titles.length]}`,
  image: POST_PLACEHOLDER,
  href: `#dummy-article-${index + 1}`,
  publishedAt: `2026-11-${String(28 - index).padStart(2, "0")}`,
  author: "Demo author",
  readingMinutes: 3 + (index % 4),
  category: topics[index % topics.length],
  featured: index % 3 === 0,
  status: "published",
}));
