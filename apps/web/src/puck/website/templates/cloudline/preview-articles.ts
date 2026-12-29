import { publishedDemoArticles } from "../../article-source.ts";
import { placeholderArticles } from "../../placeholder-articles.ts";
import { demoArticles } from "./data.ts";

// Old preview links remain valid while the stories use clearly fictional content.
export const cloudlinePreviewArticles = [
  ...publishedDemoArticles,
  ...[...demoArticles, ...placeholderArticles].map(({ id }, index) => ({
    ...publishedDemoArticles[index % publishedDemoArticles.length],
    slug: id,
  })),
];
