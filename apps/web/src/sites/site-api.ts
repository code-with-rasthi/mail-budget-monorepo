import { cacheLife, cacheTag } from "next/cache";
import type { Data } from "@puckeditor/core";
import { API_URL } from "@/lib/api";
import type { PublishedForms } from "@/lib/site-forms";

/**
 * Reads published sites from the API's public endpoints, on the server. The
 * web container may reach the API at a private address (API_INTERNAL_URL,
 * e.g. http://api:4000 in Docker); browsers never call these.
 */
const API = (process.env.API_INTERNAL_URL ?? API_URL).replace(/\/$/, "");

export type PublicPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  coverUrl: string | null;
  publishedAt: string | null;
  featured: boolean;
  readingMinutes: number | null;
  seoTitle: string | null;
  seoDescription: string | null;
  authors: { id: string; displayName: string; bio: string }[];
  categories: { id: string; name: string; slug: string }[];
  body?: unknown;
};

export type PublicPage = {
  id: string;
  type: "HOME" | "ARCHIVE" | "POST" | "PAGE";
  path: string;
  title: string;
  seoTitle: string | null;
  seoDescription: string | null;
  data: Data;
};

export type PublicSite = {
  publication: { id: string; name: string; slug: string; description: string | null };
  host: string;
  redirectTo: string | null;
  website: {
    version: number;
    onboarding: { pageId: string; formBlockId: string } | null;
    pages: PublicPage[];
    parts: { header: Data | null; footer: Data | null; articleLayout: Data | null };
    forms?: PublishedForms;
  };
  posts: PublicPost[];
};

export type SiteResult =
  | { ok: true; site: PublicSite }
  | { ok: false; code: "site_not_found" | "site_not_published"; name?: string };

async function getJson(path: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(API + path, { headers: { accept: "application/json" } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** A site's published content. Cached for up to 30 seconds, so a publish shows within that. */
export async function getSite(host: string): Promise<SiteResult> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  cacheTag(`site:${host}`);
  const { status, body } = await getJson(`/v1/public/sites?host=${encodeURIComponent(host)}`);
  if (status === 200) return { ok: true, site: body as PublicSite };
  const error = body as { code?: string; details?: { publication?: { name?: string } } } | null;
  if (status === 404 && error?.code === "site_not_published")
    return { ok: false, code: "site_not_published", name: error.details?.publication?.name };
  if (status === 404) return { ok: false, code: "site_not_found" };
  throw new Error(`Site lookup failed for ${host}: HTTP ${status}`);
}

/** One published post with its body, or null. */
export async function getPost(host: string, slug: string): Promise<PublicPost | null> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 30, expire: 300 });
  cacheTag(`site:${host}`);
  const { status, body } = await getJson(
    `/v1/public/sites/posts/${encodeURIComponent(slug)}?host=${encodeURIComponent(host)}`,
  );
  if (status === 200) return body as PublicPost;
  if (status === 404) return null;
  throw new Error(`Post lookup failed for ${host}/${slug}: HTTP ${status}`);
}
