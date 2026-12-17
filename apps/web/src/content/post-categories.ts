import type { ArticleDocument, PostCategory } from "./model";

export const MAX_POST_CATEGORIES = 5;

export function withPostCategory(
  article: ArticleDocument,
  category: PostCategory,
  selected: boolean,
): ArticleDocument {
  const current = article.categories ?? [];
  if (current.some(({ id }) => id === category.id) === selected) return article;
  if (selected && current.length >= MAX_POST_CATEGORIES)
    throw new Error("A post can have up to 5 categories.");
  const categories = selected
    ? [...current, category]
    : current.filter(({ id }) => id !== category.id);
  return { ...article, categories, category: categories[0]?.name ?? "" };
}
