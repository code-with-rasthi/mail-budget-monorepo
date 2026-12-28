import { POST_PLACEHOLDER } from "@/puck/website/placeholder-articles";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useSegmentsApi } from "./segment-source";
import { demoCampaignCount, demoList, demoSavedAudience, saveDemoAudience } from "./segment-demo";
import { listEmailTemplates } from "./email-templates-api";
import { selectEmailTemplate } from "./email-template-selection";
import { getEmailSettings } from "./email-settings-api";
import type { PostStatus } from "./model";
import { deviceTimeZone, sendTimeText, type PostEmail } from "@/lib/email-status";
import { getArticleWebsite } from "./website-api";
import type { Article } from "@/puck/website/queries";
import type { NewsletterData } from "@/puck/newsletter/model";
import { audienceChanges, type AudienceSegment, type CampaignAudience } from "./campaign-audience-model";
export { audienceChanges, type CampaignAudience } from "./campaign-audience-model";
import { toArticle, type ApiFullPost } from "@/content/remote-post";
import { publishWarning } from "@/content/sample-content";

/** A post as GET /publications/:id/posts lists it (the body is left out). */
export interface ApiPost {
  id: string;
  version: number;
  status: "DRAFT" | "SCHEDULED" | "PUBLISHED" | "ARCHIVED";
  title: string;
  slug: string;
  excerpt: string;
  coverUrl: string | null;
  emailSubject: string;
  emailPreheader: string;
  featured: boolean;
  readingMinutes: number | null;
  sendEmail: boolean;
  publishOnWeb: boolean;
  audience?: "EVERYONE" | "FREE" | "PAID";
  emailAudience?: CampaignAudience["audience"] | null;
  emailIncludeSegments?: string[];
  emailExcludeSegments?: string[];
  reviewRequestedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  byline: string;
  authorIds: string[];
  createdById: string | null;
  categories: { id: string; name: string }[];
  published: { versionId: string; sourceVersion: number; lastPublishedAt: string; onWeb: boolean } | null;
  /** The one time this post was, or will be, emailed. */
  email: PostEmail;
}

/** One row of the Posts table. */
export interface PostRow {
  id: string;
  title: string;
  excerpt: string;
  status: PostStatus;
  /** What the status badge can't say: "Unpublished", "In review", "Changes not published", when its email goes out. */
  note: string;
  /** ISO date shown in the Date column: when it went live, otherwise the last edit. */
  date: string;
  /** Where it really went: on the website, in people's inboxes. */
  channels: ("web" | "email")[];
  /** Publishing would change what is on the website. A post that only goes out by email is sent instead. */
  canPublish: boolean;
  /** It can still be emailed, once. */
  canSend: boolean;
  post: ApiPost;
}

export const postsUrl = (publicationId: string) => "/publications/" + publicationId + "/posts";
/** Opens the Send window in the editor. */
export const postSendHref = (publicationId: string, postId: string) =>
  postEditorHref(publicationId, postId) + "&send=1";
/** `goTo` is a field or block for the editor to open at (a SampleTarget). */
export const postEditorHref = (publicationId: string, postId: string, goTo?: string) =>
  "/content?publication=" + publicationId + "&post=" + postId +
  (goTo ? "&goto=" + encodeURIComponent(goTo) : "");

export function toPostRow(post: ApiPost): PostRow {
  const live = post.status === "PUBLISHED";
  const { email } = post;
  const changes = live && !!post.published && post.published.sourceVersion !== post.version;
  const note =
    email?.state === "scheduled" && email.scheduledAt
      ? "Email goes out " + sendTimeText(email.scheduledAt, deviceTimeZone())
      : post.status === "SCHEDULED"
      ? "Email is about to go out"
      : post.status === "ARCHIVED"
      ? "Unpublished"
      : post.reviewRequestedAt && !live
        ? "Waiting for review"
        : changes
          ? "Changes not published"
          : live
            ? ""
            : "Not published";
  return {
    id: post.id,
    title: post.title.trim() || "Untitled post",
    excerpt: post.excerpt,
    status: live ? "Published" : post.status === "SCHEDULED" ? "Scheduled" : "Draft",
    note,
    date: (live && post.publishedAt) || post.updatedAt,
    channels: [
      ...(live && post.published?.onWeb ? (["web"] as const) : []),
      ...(email?.state === "sending" || email?.state === "sent" ? (["email"] as const) : []),
    ],
    canPublish: live ? changes && (post.publishOnWeb || !!post.published?.onWeb) : post.publishOnWeb,
    canSend: post.sendEmail && (!email || email.state === "failed"),
    post,
  };
}

type Load =
  { state: "loading" } | { state: "ready"; rows: PostRow[] } | { state: "error"; message: string };

/** Every post of the publication, newest edit first. */
export function usePosts(publicationId: string | undefined, enabled = true) {
  const [result, setResult] = useState<{ publicationId: string; load: Load }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!publicationId || !enabled) return;
    let active = true;
    (async () => {
      const posts: ApiPost[] = [];
      let cursor: string | null = null;
      // A publication rarely has thousands of posts; stop at 1,000 to stay quick.
      for (let page = 0; page < 10; page++) {
        const res: { items: ApiPost[]; nextCursor: string | null } = await api(
          postsUrl(publicationId) + "?limit=100" + (cursor ? "&cursor=" + cursor : ""),
        );
        posts.push(...res.items);
        cursor = res.nextCursor;
        if (!cursor) break;
      }
      return posts;
    })()
      .then((posts) => active && setResult({ publicationId, load: { state: "ready", rows: posts.map((post) => toPostRow(withSampleAudience(publicationId, post))) } }))
      .catch((err: ApiError) => active && setResult({ publicationId, load: { state: "error", message: err.message } }));
    return () => {
      active = false;
    };
  }, [publicationId, enabled, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const load: Load = enabled && result?.publicationId === publicationId
    ? result?.load ?? { state: "loading" }
    : { state: "loading" };
  return { load, reload };
}

export function websiteArticles(rows: PostRow[], publicationId: string): Article[] {
  return rows.flatMap(({ post }) => {
    if (post.status !== "PUBLISHED" || !post.publishOnWeb) return [];
    return [{
      id: post.id,
      publicationId,
      title: post.title,
      excerpt: post.excerpt,
      image: post.coverUrl || POST_PLACEHOLDER,
      href: postEditorHref(publicationId, post.id),
      publishedAt: post.publishedAt ?? post.updatedAt,
      author: post.byline,
      readingMinutes: post.readingMinutes ?? 3,
      category: post.categories[0]?.name ?? "",
      featured: post.featured,
      status: "published",
    }];
  });
}

export async function newPostTemplates(publicationId: string) {
  const [templates, website, settings] = await Promise.all([
    listEmailTemplates(publicationId),
    getArticleWebsite(publicationId).catch((err: ApiError) => {
      if (err.code === "website_not_found") return null;
      throw err;
    }),
    getEmailSettings(publicationId),
  ]);
  const selection = selectEmailTemplate(
    [...templates.catalog, ...templates.mine],
    settings.defaultTemplateId,
    website?.template?.catalogKey,
  );
  return { ...templates, ...selection };
}

export async function createPost(
  publicationId: string,
  fields: {
    title: string;
    excerpt: string;
    publishOnWeb: boolean;
    sendEmail: boolean;
    emailTemplateId: string;
    emailLayout?: NewsletterData;
    emailAudience?: CampaignAudience["audience"];
    emailIncludeSegments?: string[];
    emailExcludeSegments?: string[];
  },
) {
  if (useSegmentsApi) return api<ApiPost>(postsUrl(publicationId), { method: "POST", body: fields });
  const { emailAudience, emailIncludeSegments, emailExcludeSegments, ...body } = fields;
  const post = await api<ApiPost>(postsUrl(publicationId), { method: "POST", body });
  if (emailAudience !== undefined || emailIncludeSegments !== undefined || emailExcludeSegments !== undefined) {
    saveDemoAudience(publicationId, post.id, audienceOf({ ...post, emailAudience, emailIncludeSegments, emailExcludeSegments }));
  }
  return withSampleAudience(publicationId, post);
}

export async function updatePost(
  publicationId: string,
  post: ApiPost,
  changes: Partial<Pick<ApiPost, "title" | "excerpt" | "publishOnWeb" | "sendEmail" | "emailAudience" | "emailIncludeSegments" | "emailExcludeSegments">>,
) {
  const url = postsUrl(publicationId) + "/" + post.id;
  if (useSegmentsApi) return api<ApiPost>(url, { method: "PATCH", body: { version: post.version, ...changes } });
  const { emailAudience, emailIncludeSegments, emailExcludeSegments, ...body } = changes;
  const updated = Object.keys(body).length
    ? await api<ApiPost>(url, { method: "PATCH", body: { version: post.version, ...body } })
    : post;
  if (emailAudience !== undefined || emailIncludeSegments !== undefined || emailExcludeSegments !== undefined) {
    const current = campaignAudienceFor(publicationId, post);
    saveDemoAudience(publicationId, post.id, {
      audience: emailAudience ?? current.audience,
      emailIncludeSegments: emailIncludeSegments ?? current.emailIncludeSegments,
      emailExcludeSegments: emailExcludeSegments ?? current.emailExcludeSegments,
    });
  }
  return withSampleAudience(publicationId, updated);
}

/** Who gets the email. `post.audience` is something else: who can read it on the website. */
export function audienceOf(post: Pick<ApiPost, "emailAudience" | "emailIncludeSegments" | "emailExcludeSegments">): CampaignAudience {
  return {
    audience: post.emailAudience ?? "EVERYONE",
    emailIncludeSegments: post.emailIncludeSegments ?? [],
    emailExcludeSegments: post.emailExcludeSegments ?? [],
  };
}
export function campaignAudienceFor(publicationId: string, post: Pick<ApiPost, "id" | "emailAudience" | "emailIncludeSegments" | "emailExcludeSegments">) {
  return (!useSegmentsApi && typeof window !== "undefined" ? demoSavedAudience(publicationId, post.id) : undefined) ?? audienceOf(post);
}
function withSampleAudience(publicationId: string, post: ApiPost) {
  return useSegmentsApi ? post : { ...post, ...audienceChanges(campaignAudienceFor(publicationId, post)) };
}
export async function listAudienceSegments(publicationId: string): Promise<AudienceSegment[]> {
  if (!useSegmentsApi) return demoList(publicationId).map(({ id, name, _count }) => ({ id, name, members: _count.members }));
  return api<AudienceSegment[]>(postsUrl(publicationId) + "/audience/segments");
}
export async function previewCampaignAudience(publicationId: string, body: CampaignAudience) {
  if (!useSegmentsApi) return demoCampaignCount(publicationId, body);
  return api<{ count: number; paused?: string }>(postsUrl(publicationId) + "/audience/preview", { method: "POST", body });
}
export async function listDraftsForSegment(publicationId: string) {
  const items: ApiPost[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: ApiPost[]; nextCursor: string | null } = await api(postsUrl(publicationId) + "?status=DRAFT&limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return items.map((post) => withSampleAudience(publicationId, post));
}

/** The warning about leftover template content, or null when the post is ready to publish. */
export async function postPublishWarning(publicationId: string, post: ApiPost) {
  const full = await api<ApiFullPost>(postsUrl(publicationId) + "/" + post.id);
  return publishWarning(toArticle(full));
}

/** Puts the post on the website. Emailing it is up to the Send window. */
export function publishPost(publicationId: string, post: ApiPost) {
  return api<ApiPost>(postsUrl(publicationId) + "/" + post.id + "/publish", {
    method: "POST",
    body: { version: post.version, email: false },
  });
}

export function unpublishPost(publicationId: string, post: ApiPost) {
  return api<ApiPost>(postsUrl(publicationId) + "/" + post.id + "/unpublish", { method: "POST" });
}

export function requestReview(publicationId: string, post: ApiPost) {
  return api<ApiPost>(postsUrl(publicationId) + "/" + post.id + "/request-review", {
    method: "POST",
  });
}

export function deletePost(publicationId: string, post: ApiPost) {
  return api<void>(postsUrl(publicationId) + "/" + post.id, { method: "DELETE" });
}
