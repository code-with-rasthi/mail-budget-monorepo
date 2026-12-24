import type { Article } from "../puck/website/queries";
import type { ArticleRecord, BodyData, ContentLibrary } from "./model";
import { defaultBodyStyle, postEmailFields } from "./model.ts";
import { upgradeAuthors } from "./authors.ts";
import { upgradeContentBranding } from "../puck/website/templates/cloudline/branding.ts";
import { demoArticles } from "../puck/website/templates/cloudline/data.ts";
import { placeholderArticles, POST_PLACEHOLDER } from "../puck/website/placeholder-articles.ts";

export function sampleBody(id: string): BodyData {
  return {
    root: { props: {} },
    content: [
      {
        type: "BodyText",
        props: {
          id: `${id}-intro`,
          name: "Introduction",
          style: { ...defaultBodyStyle },
          html: "<p>This is <strong>dummy article content</strong> for testing the shared newsletter body. Edit it once and preview the same content on the website and in the email.</p>",
        },
      },
      {
        type: "BodyHeading",
        props: {
          id: `${id}-heading`,
          name: "Section heading",
          style: { ...defaultBodyStyle, fontSize: 28 },
          html: "An idea worth exploring",
          level: "h2",
        },
      },
      {
        type: "BodyText",
        props: {
          id: `${id}-text`,
          name: "Story",
          style: { ...defaultBodyStyle },
          html: "<p>Use this space for your story, useful examples and links. You can add images, buttons, containers and two-column sections using the content blocks.</p><ul><li>Write one shared body.</li><li>Preview the web and email layouts.</li><li>Publish when your article is ready.</li></ul>",
        },
      },
      {
        type: "BodyColumns",
        props: {
          id: `${id}-columns`,
          name: "Two perspectives",
          style: { ...defaultBodyStyle },
          left: [
            {
              type: "BodyText",
              props: {
                id: `${id}-left`,
                name: "Left column",
                style: { ...defaultBodyStyle, background: "#EFF7FF" },
                html: "<p><strong>A practical takeaway</strong></p><p>This is placeholder content in the first column.</p>",
              },
            },
          ],
          right: [
            {
              type: "BodyText",
              props: {
                id: `${id}-right`,
                name: "Right column",
                style: { ...defaultBodyStyle, background: "#EFF7FF" },
                html: "<p><strong>Something to try</strong></p><p>This is placeholder content in the second column.</p>",
              },
            },
          ],
        },
      },
    ],
  };
}
function recordFor(post: Article, placeholder: boolean): ArticleRecord {
  const article = {
    ...post,
    slug: post.id,
    href: `/articles/${post.id}`,
    excerpt: "A sample story for your publication’s newsletter and website.",
    emailSubject: post.title,
    emailPreheader: "A few ideas worth making time for.",
    body: sampleBody(post.id),
  };
  return {
    id: post.id,
    draft: structuredClone(article),
    published: structuredClone(article),
    placeholder,
  };
}
function createCloudlinePreviewLibrary(): ContentLibrary {
  return upgradeAuthors({
    version: 1,
    records: [
      ...demoArticles.map((post) => recordFor(post, false)),
      ...placeholderArticles.map((post) => recordFor(post, true)),
    ],
  });
}
export const cloudlinePreviewLibrary = createCloudlinePreviewLibrary();

export function localDraftLibrary(saved?: ContentLibrary): ContentLibrary {
  if (!saved) return { version: 1, records: [], templates: [] };
  const originals = new Map(cloudlinePreviewLibrary.records.map((record) => [
    record.id,
    JSON.stringify(record),
  ]));
  const current = upgradeAuthors(upgradeContentBranding(saved));
  const records = current.records
    .filter((record) => originals.get(record.id) !== JSON.stringify(record))
    .map((record) => ({
      ...record,
      draft: { ...record.draft, ...postEmailFields(record.draft) },
    }));
  const active = current.activeNewsletter;
  return {
    ...current,
    records,
    activeNewsletter: active?.startsWith("post:") && !records.some((record) => `post:${record.id}` === active)
      ? undefined
      : active,
  };
}

export const emptyContentLibrary = localDraftLibrary();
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
