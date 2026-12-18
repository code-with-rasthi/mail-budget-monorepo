import type { Data } from "@puckeditor/core";
import type { AuthorProfile, BodyData } from "@/content/model";

export type PublishedPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  image: string;
  author: string;
  category: string;
  readingMinutes: number | null;
  featured: boolean;
  publishedAt: string;
};

export type PublishedPage = {
  publication: { id: string; slug: string; name: string; description: string | null };
  onboardingFormBlockId?: string | null;
  pages: { id: string; title: string; path: string }[];
  parts: { header: Data | null; footer: Data | null };
  posts: PublishedPost[];
  content:
    | {
        kind: "page";
        page: { title: string; data: Data; seoTitle: string | null; seoDescription: string | null };
      }
    | {
        kind: "article";
        data: Data | null;
        seoTitle: string | null;
        seoDescription: string | null;
        article: PublishedPost & { body: BodyData; authors: Omit<AuthorProfile, "publicationId">[] };
      };
};
