import type { PostEmail } from "../lib/email-status";
import type { NewsletterData } from "../puck/newsletter/model";
import { postEmailFields } from "./model.ts";
import type {
  ArticleDocument,
  AuthorProfile,
  BodyData,
  NewsletterDesign,
  PostCategory,
  SavedNewsletterTemplate,
} from "./model";

/**
 * Mapping between a post in the API and the editor's ArticleDocument.
 * The editor's local checks expect one publication key on articles and author
 * profiles, so API posts use it too; the real publication id lives in the store.
 */
export const LOCAL_PUBLICATION = "flywill";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `/content?publication=<uuid>&post=<uuid>` opens that post from the API;
 * `&template=<uuid>` instead opens one of the publication's email templates.
 */
export function remotePostTarget(
  search: string,
): { publicationId: string; postId: string | null; templateId: string | null } | null {
  const params = new URLSearchParams(search);
  const publicationId = params.get("publication");
  const id = (key: string) => {
    const value = params.get(key);
    return value && UUID.test(value) ? value : null;
  };
  const postId = id("post");
  const templateId = postId ? null : id("template");
  return publicationId && UUID.test(publicationId) && (postId || templateId)
    ? { publicationId, postId, templateId }
    : null;
}

export interface ApiAuthor {
  id: string;
  displayName: string;
  bio: string | null;
  avatarUrl?: string | null;
  avatarAssetId?: string | null;
  userId?: string | null;
  status?: string;
  /** From GET /authors: whether the signed-in person may put this author on a post. */
  assignable?: boolean;
  /** Whether they may change this profile. */
  editable?: boolean;
}

/** A post as GET /publications/:id/posts/:postId returns it. */
export interface ApiFullPost {
  id: string;
  version: number;
  status: "DRAFT" | "SCHEDULED" | "PUBLISHED" | "ARCHIVED";
  title: string;
  slug: string;
  excerpt: string;
  coverUrl: string | null;
  body: BodyData;
  emailSubject: string;
  emailPreheader: string;
  emailLayout: NewsletterData | null;
  featured: boolean;
  readingMinutes: number | null;
  sendEmail: boolean;
  audience?: "EVERYONE" | "FREE" | "PAID";
  emailAudience?: "EVERYONE" | "FREE" | "PAID" | null;
  emailIncludeSegments?: string[];
  emailExcludeSegments?: string[];
  publishOnWeb: boolean;
  reviewRequestedAt: string | null;
  publishedAt: string | null;
  updatedAt: string;
  byline: string;
  authorIds: string[];
  authors: ApiAuthor[];
  categories: PostCategory[];
  published: { versionId: string; sourceVersion: number; lastPublishedAt: string; onWeb: boolean } | null;
  /** The one time this post was, or will be, emailed. */
  email: PostEmail;
}

export function toAuthorProfile(author: ApiAuthor): AuthorProfile {
  return {
    id: author.id,
    publicationId: LOCAL_PUBLICATION,
    displayName: author.displayName,
    avatarUrl: author.avatarUrl ?? "",
    avatarAssetId: author.avatarAssetId,
    bio: author.bio ?? "",
    ...(author.userId ? { userId: author.userId } : {}),
    ...(author.editable === false ? { editable: false } : {}),
  };
}

export function toArticle(post: ApiFullPost): ArticleDocument {
  const live = post.status === "PUBLISHED";
  return {
    id: post.id,
    publicationId: LOCAL_PUBLICATION,
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    image: post.coverUrl ?? "",
    href: "/articles/" + post.slug,
    publishedAt: post.publishedAt ?? post.updatedAt,
    publicationDate: post.publishedAt,
    author: post.byline,
    authorIds: post.authorIds,
    authors: post.authors.map(toAuthorProfile),
    readingMinutes: post.readingMinutes ?? 3,
    category: post.categories[0]?.name ?? "",
    categories: post.categories,
    featured: post.featured,
    status: live ? "published" : "draft",
    ...postEmailFields({ ...post, emailTemplate: post.emailLayout }),
    body: post.body,
    ...(post.emailLayout ? { emailTemplate: post.emailLayout } : {}),
    publishOnWeb: post.publishOnWeb,
    sendEmail: post.sendEmail,
    webAccess: post.audience ?? "EVERYONE",
  };
}

/** Another key order, from the database, or the empty `zones` the editor adds is no change to the post. */
const sorted = (value: unknown) =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item)
            .filter(([key, entry]) => key !== "zones" || Object.keys(entry ?? {}).length)
            .sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : item,
  );
export const same = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b) || sorted(a) === sorted(b);

/**
 * The PATCH fields that differ between the last saved article and the current one.
 * The API sets publication dates. Authors are sent only if the API knows their IDs.
 */
export function postChanges(
  saved: ArticleDocument,
  current: ArticleDocument,
  known: ReadonlySet<string>,
): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  const text = ["title", "slug", "excerpt"] as const;
  for (const key of text) if (saved[key] !== current[key]) changes[key] = current[key];
  if (saved.image !== current.image) changes.coverUrl = current.image.trim() || null;
  if (saved.featured !== current.featured) changes.featured = current.featured;
  if (saved.readingMinutes !== current.readingMinutes)
    changes.readingMinutes = current.readingMinutes;
  if (saved.publishOnWeb !== current.publishOnWeb) changes.publishOnWeb = current.publishOnWeb;
  if (saved.sendEmail !== current.sendEmail) changes.sendEmail = current.sendEmail;
  if (saved.webAccess !== current.webAccess) changes.audience = current.webAccess ?? "EVERYONE";
  if (!same(saved.body, current.body)) changes.body = current.body;
  if (!same(saved.emailTemplate ?? null, current.emailTemplate ?? null))
    changes.emailLayout = current.emailTemplate ?? null;
  const ids = current.authorIds ?? [];
  if (!same(saved.authorIds ?? [], ids) && ids.every((id) => known.has(id)))
    changes.authorIds = ids;
  // Only send the relation when the ordered selection changes. An empty array
  // clears the relation; older browser records may have no selection field.
  const categoryIds = current.categories?.map(({ id }) => id);
  if (categoryIds && !same(saved.categories?.map(({ id }) => id) ?? [], categoryIds))
    changes.categoryIds = categoryIds;
  return changes;
}

/** A publication template as GET /publications/:id/templates/:templateId returns it. */
export interface ApiTemplate {
  id: string;
  name: string;
  description: string | null;
  revision: number;
  version: number;
  hasUnsavedChanges: boolean;
  updatedAt: string;
  saved?: NewsletterDesign;
  draft?: NewsletterDesign | null;
}

export function toSavedTemplate(template: ApiTemplate): SavedNewsletterTemplate {
  const saved = template.saved!;
  return {
    id: template.id,
    name: saved.name,
    body: saved.body,
    email: saved.email,
    ...(template.draft ? { draft: template.draft } : {}),
  };
}

export type TemplateOp =
  /** "Save template": the saved design changed, so store it as the draft and save a version. */
  | { type: "save"; id: string; design: NewsletterDesign }
  | { type: "draft"; id: string; design: NewsletterDesign }
  | { type: "discard"; id: string };

/** Whether the API's copy of a post is `article`, so nobody else changed it. The API trims text. */
export function isSavedPost(post: ApiFullPost, article: ArticleDocument, known: ReadonlySet<string>) {
  const tidy = {
    ...article,
    title: article.title.trim(),
    slug: article.slug.trim().toLowerCase(),
    excerpt: article.excerpt.trim(),
    image: article.image.trim(),
  };
  return !Object.keys(postChanges(toArticle(post), tidy, known)).length;
}

/** The fields of a new post that keeps `article`'s content. It gets its own address and author. */
export function postCopy(article: ArticleDocument) {
  const empty = { title: "", slug: article.slug, excerpt: "", image: "" } as ArticleDocument;
  return { ...postChanges(empty, article, new Set()), title: copyName(article.title || "Untitled post", 200) };
}

export const copyName = (name: string, max: number) => name.trim().slice(0, max - 7) + " (copy)";

const design = (t: NewsletterDesign): NewsletterDesign => ({
  name: t.name,
  body: t.body,
  email: t.email,
});

/** Whether the API's copy of a template is `expected`. The API trims names and drops a draft that changes nothing. */
export function isSavedTemplate(template: ApiTemplate, expected: SavedNewsletterTemplate) {
  const tidy = (t: NewsletterDesign) => ({ ...design(t), name: t.name.trim() });
  const parts = (t: SavedNewsletterTemplate) => {
    const saved = tidy(t);
    const draft = t.draft && tidy(t.draft);
    return [saved, draft && !same(draft, saved) ? draft : null];
  };
  return same(parts(toSavedTemplate(template)), parts(expected));
}

/**
 * What to send so the API's templates match the editor's. Only templates the
 * API already has are compared: new ones are created when they're named, and
 * the editor never deletes one.
 */
export function templateOps(
  saved: readonly SavedNewsletterTemplate[],
  current: readonly SavedNewsletterTemplate[],
): TemplateOp[] {
  const ops: TemplateOp[] = [];
  for (const now of current) {
    const before = saved.find((t) => t.id === now.id);
    if (!before || before === now) continue;
    if (!same(design(before), design(now))) {
      ops.push({ type: "save", id: now.id, design: design(now) });
      if (now.draft) ops.push({ type: "draft", id: now.id, design: now.draft });
    } else if (now.draft && !same(before.draft, now.draft))
      ops.push({ type: "draft", id: now.id, design: now.draft });
    else if (!now.draft && before.draft) ops.push({ type: "discard", id: now.id });
  }
  return ops;
}
