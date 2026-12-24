import type { ArticleDocument, BodyData, ContentLibrary } from "./model";
import { BODY_HEADING_LEVELS, BODY_TYPES, CONTENT_KEY, DIVIDER_LABEL_LIMIT, postEmailFields } from "./model.ts";
import { renderBody } from "./render.ts";
import { COLUMN_SLOTS } from "../puck/shared/columns.ts";
import { newsletterColumnSlots } from "./columns.ts";
import { validDocument } from "../components/editor/workspace-model.ts";
import { renderNewsletter } from "../puck/newsletter/render.ts";
import { validAuthor, withArticleAuthors } from "./authors.ts";

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
export function validBody(value: unknown): value is BodyData {
  if (
    !object(value) ||
    !object(value.root) ||
    !object(value.root.props) ||
    !Array.isArray(value.content)
  )
    return false;
  const ids = new Set<string>();
  const walk = (items: unknown, depth = 0): boolean =>
    Array.isArray(items) &&
    depth <= 8 &&
    items.length <= 400 &&
    items.every((node) => {
      if (
        !object(node) ||
        !BODY_TYPES.includes(node.type as (typeof BODY_TYPES)[number]) ||
        !object(node.props)
      )
        return false;
      const p = node.props;
      if (typeof p.id !== "string" || !p.id || ids.has(p.id) || ids.size >= 400 || !object(p.style))
        return false;
      ids.add(p.id);
      if (
        ["BodyText", "BodyList", "BodyHeading"].includes(String(node.type)) &&
        (typeof p.html !== "string" || p.html.length > 100000)
      )
        return false;
      if (node.type === "BodyHeading" && !BODY_HEADING_LEVELS.some((level) => level === p.level)) return false;
      if (node.type === "BodyImage" && (typeof p.src !== "string" || typeof p.alt !== "string"))
        return false;
      if (node.type === "BodyVideo" &&
        (typeof p.url !== "string" || p.url.length > 2048 ||
          typeof p.thumbnail !== "string" || p.thumbnail.length > 2048 ||
          typeof p.title !== "string" || p.title.length > 200)) return false;
      if (node.type === "BodyButton" && (typeof p.href !== "string" || typeof p.label !== "string"))
        return false;
      if (node.type === "BodyDivider" && p.label !== undefined &&
        (typeof p.label !== "string" || p.label.length > DIVIDER_LABEL_LIMIT)) return false;
      if (node.type === "BodyColumns") {
        const active = newsletterColumnSlots(p);
        if (!COLUMN_SLOTS.every((slot) => active.includes(slot)
          ? walk(p[slot], depth + 1)
          : p[slot] === undefined || (Array.isArray(p[slot]) && p[slot].length === 0))) return false;
      }
      if (node.type === "BodyContainer" && !walk(p.content, depth + 1)) return false;
      return true;
    });
  return (
    walk(value.content) &&
    (!value.zones || (object(value.zones) && !Object.keys(value.zones).length))
  );
}
function validArticle(value: unknown): value is ArticleDocument {
  if (!object(value)) return false;
  return (
    [
      "id",
      "publicationId",
      "title",
      "slug",
      "excerpt",
      "emailSubject",
      "emailPreheader",
      "image",
      "href",
      "publishedAt",
      "author",
      "category",
    ].every((key) => typeof value[key] === "string") &&
    typeof value.featured === "boolean" &&
    typeof value.readingMinutes === "number" &&
    Number.isFinite(value.readingMinutes) &&
    ["draft", "published"].includes(String(value.status)) &&
    (value.authorIds === undefined ||
      (Array.isArray(value.authorIds) &&
        value.authorIds.length <= 10 &&
        value.authorIds.every((id) => typeof id === "string" && !!id) &&
        new Set(value.authorIds).size === value.authorIds.length)) &&
    (value.authors === undefined ||
      (Array.isArray(value.authors) &&
        value.authors.length <= 10 &&
        value.authors.every(
          (profile) => validAuthor(profile) && profile.publicationId === value.publicationId,
        ))) &&
    validBody(value.body) &&
    (value.emailTemplate === undefined || validDocument(value.emailTemplate, true)) &&
    (value.templateId === undefined || typeof value.templateId === "string") &&
    (value.templateName === undefined || typeof value.templateName === "string")
  );
}
export function validLibrary(value: unknown): value is ContentLibrary {
  if (
    !object(value) ||
    value.version !== 1 ||
    (value.brandingRevision !== undefined && value.brandingRevision !== 1) ||
    !Array.isArray(value.records) ||
    value.records.length > 200
  )
    return false;
  const ids = new Set<string>();
  const publishedSlugs = new Set<string>();
  if (
    value.authors !== undefined &&
    (!Array.isArray(value.authors) ||
      value.authors.length > 100 ||
      !value.authors.every((p) => validAuthor(p) && p.publicationId === "flywill") ||
      new Set(value.authors.map((p) => p.id)).size !== value.authors.length)
  )
    return false;
  if (
    value.activeNewsletter !== undefined &&
    (typeof value.activeNewsletter !== "string" ||
      !/^(post|template):.+$/.test(value.activeNewsletter))
  )
    return false;
  if (value.templates !== undefined) {
    if (!Array.isArray(value.templates) || value.templates.length > 100) return false;
    const templateIds = new Set<string>();
    const design = (item: unknown): boolean =>
      object(item) &&
      typeof item.name === "string" &&
      item.name.length <= 80 &&
      validBody(item.body) &&
      validDocument(item.email, true);
    for (const template of value.templates) {
      if (
        !object(template) ||
        typeof template.id !== "string" ||
        !template.id ||
        templateIds.has(template.id) ||
        !design(template) ||
        !String(template.name).trim() ||
        (template.draft !== undefined && !design(template.draft))
      )
        return false;
      templateIds.add(template.id);
    }
  }
  return value.records.every((record) => {
    if (
      !object(record) ||
      typeof record.id !== "string" ||
      !record.id ||
      ids.has(record.id) ||
      typeof record.placeholder !== "boolean" ||
      !validArticle(record.draft) ||
      record.id !== record.draft.id ||
      record.draft.publicationId !== "flywill"
    )
      return false;
    ids.add(record.id);
    if (record.published !== undefined) {
      if (
        !validArticle(record.published) ||
        record.published.id !== record.id ||
        record.published.publicationId !== "flywill" ||
        record.published.status !== "published" ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.published.slug) ||
        publishedSlugs.has(record.published.slug)
      )
        return false;
      publishedSlugs.add(record.published.slug);
    }
    return true;
  });
}
export function updateArticleDraft(
  library: ContentLibrary,
  id: string,
  draft: ArticleDocument,
): ContentLibrary {
  if (draft.id !== id || draft.publicationId !== "flywill" || !validArticle(draft))
    throw new Error("This article draft is invalid.");
  if (!library.records.some((record) => record.id === id))
    throw new Error("This article no longer exists.");
  return {
    ...library,
    records: library.records.map((record) =>
      record.id === id ? { ...record, draft: structuredClone({ ...draft, ...postEmailFields(draft) }) } : record,
    ),
  };
}
export function publishArticle(
  library: ContentLibrary,
  id: string,
  baseUrl?: string,
): ContentLibrary {
  const record = library.records.find((record) => record.id === id);
  if (!record) throw new Error("Choose an article to publish.");
  const draft = withArticleAuthors(record.draft, library.authors);
  if (
    draft.authorIds &&
    (!draft.authorIds.length ||
      draft.authorIds.some(
        (id) =>
          !library.authors?.some((p) => p.id === id && p.publicationId === draft.publicationId),
      ))
  )
    throw new Error("Choose at least one author from this publication before publishing.");
  if (!draft.title.trim() || draft.title.length > 200 || !draft.author.trim())
    throw new Error("Add an article title and author before publishing.");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug))
    throw new Error("Use lowercase letters, numbers and hyphens in the article slug.");
  if (
    library.records.some(
      (other) =>
        other.id !== id &&
        (other.draft.slug === draft.slug || other.published?.slug === draft.slug),
    )
  )
    throw new Error("Another article uses this slug.");
  if (!draft.body.content.length) throw new Error("Add article content before publishing.");
  if (!Number.isFinite(Date.parse(draft.publishedAt)))
    throw new Error("Choose a valid publication date.");
  const issues = renderBody(draft.body, "web").issues;
  if (issues.length) throw new Error(issues[0].message);
  if (draft.emailTemplate && draft.sendEmail !== false) {
    if (draft.emailTemplate.content.filter((node) => node.type === "EmailArticleBody").length !== 1)
      throw new Error("Include Article Content exactly once before publishing.");
    const email = renderNewsletter(draft.emailTemplate, {
      article: draft,
      baseUrl,
    });
    if (email.issues.length) throw new Error(email.issues[0].message);
  }
  const published = structuredClone({
    ...draft,
    ...postEmailFields(draft),
    status: "published" as const,
    href: `/articles/${draft.slug}`,
  });
  return {
    ...library,
    records: library.records.map((other) => (other.id === id ? { ...other, published } : other)),
  };
}
export function publishedArticles(library: ContentLibrary, placeholder?: boolean) {
  return library.records.flatMap((record) =>
    record.published && (placeholder === undefined || record.placeholder === placeholder)
      ? [record.published]
      : [],
  );
}
export function findArticle(library: ContentLibrary, slug: string, draft = false) {
  return library.records
    .map((record) => (draft ? record.draft : record.published))
    .find((article) => article?.slug === slug && article.publicationId === "flywill");
}

/** Compare before writing so an older tab cannot silently replace a newer content library. */
export function createContentRepository(storage: Pick<Storage, "getItem" | "setItem">) {
  let expected: string | null | undefined;
  let loaded = false;
  return {
    load() {
      const raw = storage.getItem(CONTENT_KEY);
      expected = raw;
      loaded = false;
      if (raw === null) {
        loaded = true;
        return null;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error("Saved articles could not be read. The original data has been kept.");
      }
      if (!validLibrary(parsed))
        throw new Error("Saved articles need recovery. The original data has been kept.");
      loaded = true;
      return parsed;
    },
    save(library: ContentLibrary) {
      if (!loaded) throw new Error("Load and recover saved articles before replacing them.");
      if (!validLibrary(library)) throw new Error("The article library could not be validated.");
      const current = storage.getItem(CONTENT_KEY);
      if (expected === undefined || current !== expected)
        throw new Error(
          "Articles changed in another tab. Download your draft, then refresh to load the latest version.",
        );
      if (current) storage.setItem(`${CONTENT_KEY}:backup`, current);
      const raw = JSON.stringify(library);
      storage.setItem(CONTENT_KEY, raw);
      expected = raw;
    },
  };
}
