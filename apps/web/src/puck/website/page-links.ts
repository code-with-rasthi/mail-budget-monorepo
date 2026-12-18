import { safeWebsiteLink } from "./queries.ts";
type Page = { id: string; path: string };
export function templatePagePath(
  id: "home" | "newsletter" | "journal",
  pages: (Page & { templatePageId?: string })[] = [],
) {
  const page =
    pages.find((item) => item.templatePageId === id) ?? pages.find((item) => item.id === id);
  return page ? safeWebsiteLink(page.path) : id === "home" ? "/" : `/${id}`;
}
export function resolvePageLink(
  href: string,
  pageId: string | undefined,
  pages: Page[] = [],
  allowFallback = false,
) {
  const page = pageId ? pages.find((item) => item.id === pageId) : undefined;
  if (!page) return pageId && !allowFallback ? "#" : safeWebsiteLink(href);
  const hash = href.includes("#") ? href.slice(href.indexOf("#")) : "";
  return safeWebsiteLink(`${page.path}${hash}`);
}
/** A new-tab draft link reads the existing saved workspace; it never publishes a route. */
export function draftPreviewHref(href: string, pages: Page[]) {
  if (!href.startsWith("/") || href.startsWith("//")) return safeWebsiteLink(href);
  const match = href.match(/^([^?#]*)(?:\?[^#]*)?(#.*)?$/);
  const page = pages.find((item) => item.path === (match?.[1].replace(/\/$/, "") || "/"));
  return page
    ? `/preview/website?page=${encodeURIComponent(page.id)}${match?.[2] || ""}`
    : safeWebsiteLink(href);
}
