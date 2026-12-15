import type { Article } from "./queries";
import { placeholderArticles } from "./placeholder-articles.ts";
import { createDemoArticleDataset } from "../../content/demo/articles.ts";

export type ArticleDataSource = "publication" | "placeholder" | "demo";
export const articleDataSourceOptions = [
  { label: "Publication articles", value: "publication" },
  { label: "Shared demo articles", value: "demo" },
  { label: "Legacy dummy articles (placeholder)", value: "placeholder" },
];

/** Absence retains the publication source used by every existing carousel/draft. */
export function articlesForSource(
  source: ArticleDataSource | undefined,
  environment: {
    articles: Article[];
    placeholderArticles?: Article[];
    demoArticles?: Article[];
    publicationId: string;
  },
): Article[] {
  if (source === "demo")
    return environment.demoArticles ?? createDemoArticleDataset(environment.publicationId).articles;
  if (source === "placeholder") return environment.placeholderArticles ?? placeholderArticles;
  return environment.articles;
}
