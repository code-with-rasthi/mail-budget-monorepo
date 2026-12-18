import { createDemoArticleDataset, DEMO_PUBLICATION_ID } from "../../content/demo/articles.ts";
import { aeraAssets } from "./templates/aera/assets.ts";
import type { Article } from "./queries";

export type ArticleDataSource = "publication" | "placeholder" | "demo" | "shared-demo";

const editorialCovers = [
  [aeraAssets.glassTower, "Glass towers viewed from below"],
  [aeraAssets.gallery, "A visitor in a modern gallery"],
  [aeraAssets.magazine, "An open magazine"],
  [aeraAssets.portrait, "A person wearing patterned clothing"],
  [aeraAssets.oceanRoom, "A room overlooking the sea"],
  [aeraAssets.sculpture, "A chrome sculpture"],
  [aeraAssets.cityTowers, "Contemporary city towers"],
  [aeraAssets.quarry, "Walkers in an open landscape"],
  [aeraAssets.glasses, "Glasses resting on a book"],
] as const;

export const sharedDemoArticles = createDemoArticleDataset().articles.map((article, index) => {
  const cover = editorialCovers[index % editorialCovers.length];
  return { ...article, image: cover[0], imageAlt: cover[1] };
});

export function sourcePublicationId(source: ArticleDataSource | undefined, publicationId: string) {
  return source === "shared-demo" ? DEMO_PUBLICATION_ID : publicationId;
}

/** Absence retains the publication source used by every existing carousel/draft. */
export function articlesForSource(
  source: ArticleDataSource | undefined,
  environment: {
    articles: Article[];
    placeholderArticles?: Article[];
    demoArticles?: Article[];
  },
): Article[] {
  if (source === "shared-demo") return sharedDemoArticles;
  if (source === "demo" && environment.demoArticles) return environment.demoArticles;
  if (source === "placeholder" && environment.placeholderArticles) return environment.placeholderArticles;
  return environment.articles;
}
