import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { PostStatus } from "./model";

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
  reviewRequestedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  byline: string;
  authorIds: string[];
  published: { versionId: string; sourceVersion: number; lastPublishedAt: string } | null;
}

/** One row of the Posts table. */
export interface PostRow {
  id: string;
  title: string;
  excerpt: string;
  status: PostStatus;
  /** What the status badge can't say: "Unpublished", "In review", "Changes not published". */
  note: string;
  /** ISO date shown in the Date column: when it went live, otherwise the last edit. */
  date: string;
  channels: ("web" | "email")[];
  post: ApiPost;
}

export const postsUrl = (publicationId: string) => "/publications/" + publicationId + "/posts";
export const postEditorHref = (publicationId: string, postId: string) =>
  "/content?publication=" + publicationId + "&post=" + postId;

export function toPostRow(post: ApiPost): PostRow {
  const live = post.status === "PUBLISHED";
  const note =
    post.status === "ARCHIVED"
      ? "Unpublished"
      : post.reviewRequestedAt && !live
        ? "Waiting for review"
        : live && post.published && post.published.sourceVersion !== post.version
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
      ...(post.publishOnWeb ? (["web"] as const) : []),
      ...(post.sendEmail ? (["email"] as const) : []),
    ],
    post,
  };
}

type Load =
  { state: "loading" } | { state: "ready"; rows: PostRow[] } | { state: "error"; message: string };

/** Every post of the publication, newest edit first. */
export function usePosts(publicationId: string) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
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
      .then((posts) => active && setLoad({ state: "ready", rows: posts.map(toPostRow) }))
      .catch((err: ApiError) => active && setLoad({ state: "error", message: err.message }));
    return () => {
      active = false;
    };
  }, [publicationId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { load, reload };
}

export function createPost(
  publicationId: string,
  fields: { title: string; excerpt: string; publishOnWeb: boolean; sendEmail: boolean },
) {
  return api<ApiPost>(postsUrl(publicationId), { method: "POST", body: fields });
}

export function updatePost(
  publicationId: string,
  post: ApiPost,
  changes: Partial<Pick<ApiPost, "title" | "excerpt" | "publishOnWeb" | "sendEmail">>,
) {
  return api<ApiPost>(postsUrl(publicationId) + "/" + post.id, {
    method: "PATCH",
    body: { version: post.version, ...changes },
  });
}

export function publishPost(publicationId: string, post: ApiPost) {
  return api<ApiPost>(postsUrl(publicationId) + "/" + post.id + "/publish", {
    method: "POST",
    body: { version: post.version },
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
