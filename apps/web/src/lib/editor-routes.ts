const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const localDraftsHref = "/editor?local=1";
export const localNewsletterHref = "/content?local=1";

export function publicationPostsHref(publicationId?: string) {
  return publicationId ? "/dashboard/posts?publication=" + encodeURIComponent(publicationId) : "/dashboard/posts";
}

export function isEditorId(value: string | null): value is string {
  return value !== null && UUID.test(value);
}

export function publicationEditorHref(publicationId: string, pageId?: string) {
  const query = new URLSearchParams({ publication: publicationId });
  if (pageId) query.set("page", pageId);
  return "/editor?" + query;
}

export function publicationWebsiteHref(publicationId: string) {
  return "/dashboard/website?publication=" + encodeURIComponent(publicationId);
}
