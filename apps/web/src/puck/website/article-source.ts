import type { Article } from "./queries";

export type ArticleDataSource = "publication" | "placeholder" | "demo";
/** Absence retains the publication source used by every existing carousel/draft. */
export function articlesForSource(
  source: ArticleDataSource | undefined,
  environment: {
    articles: Article[];
    placeholderArticles?: Article[];
    demoArticles?: Article[];
  },
): Article[] {
  if (source === "demo" && environment.demoArticles) return environment.demoArticles;
  if (source === "placeholder" && environment.placeholderArticles) return environment.placeholderArticles;
  return environment.articles;
}
