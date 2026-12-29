import type { ArticleRecord } from "./model";
import { POST_PLACEHOLDER } from "../puck/website/placeholder-articles.ts";

export function newArticleRecord(id: string, publishedAt: string): ArticleRecord {
  return {
    id,
    placeholder: false,
    draft: {
      id,
      publicationId: "flywill",
      title: "Untitled article",
      slug: `story-${id}`,
      excerpt: "",
      emailSubject: "",
      emailPreheader: "",
      image: POST_PLACEHOLDER,
      href: `/articles/story-${id}`,
      publishedAt,
      author: "Your name",
      readingMinutes: 3,
      category: "",
      featured: false,
      status: "draft",
      body: { root: { props: {} }, content: [] },
    },
  };
}

const preview = newArticleRecord("article-preview", "");
export const articlePreviewRecord: ArticleRecord = {
  ...preview,
  draft: { ...preview.draft, title: "Article title", author: "", image: "" },
};
