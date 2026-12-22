import { createDemoArticleDataset, DEMO_PUBLICATION_ID } from "../../content/demo/articles.ts";
import { aeraAssets } from "./templates/aera/assets.ts";
import { queryArticles, type Article, type PostQuery } from "./queries.ts";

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

/** Sections still set to a template's sample collection, which a real site must never show. */
const isSampleSource = (source: ArticleDataSource | undefined) =>
  source !== undefined && source !== "publication";

/**
 * The posts a section shows. Templates point their sections at sample articles so previews look
 * full. With `ownPosts` (a published site, or a publication's editor once it has posts) those
 * sections show the publication's posts instead.
 */
export function sectionArticles(
  source: ArticleDataSource | undefined,
  query: PostQuery,
  environment: {
    articles: Article[];
    placeholderArticles?: Article[];
    demoArticles?: Article[];
    publicationId: string;
    article?: Pick<Article, "id" | "category">;
    ownPosts?: boolean;
  },
): { posts: Article[]; sample: boolean } {
  const { article, publicationId } = environment;
  if (environment.ownPosts && isSampleSource(source)) {
    const own = (kind: PostQuery["source"]) =>
      queryArticles(environment.articles, { ...query, source: kind }, publicationId, article);
    // Hand-picked samples don't exist here, and a new publication may have featured nothing yet.
    const posts = query.source === "manual" ? [] : own(query.source);
    const fallback = query.source === "manual" || query.source === "featured";
    return { posts: posts.length || !fallback ? posts : own("latest"), sample: false };
  }
  return {
    posts: queryArticles(
      articlesForSource(source, environment),
      query,
      sourcePublicationId(source, publicationId),
      article,
    ),
    sample:
      source === "shared-demo" ||
      (source === "placeholder" && !!environment.placeholderArticles) ||
      (source === "demo" && !!environment.demoArticles),
  };
}
