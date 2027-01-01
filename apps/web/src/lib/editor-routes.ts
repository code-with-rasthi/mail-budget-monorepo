const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const localDraftsHref = "/editor?local=1";

export type PublicationEditorTarget = { publicationId: string; pageId?: string };

export function publicationEditorTarget(query: Pick<URLSearchParams, "get">): PublicationEditorTarget | null {
  const publicationId = query.get("publication");
  if (query.get("local") === "1" || !isEditorId(publicationId)) return null;
  const pageId = query.get("page");
  return { publicationId, pageId: isEditorId(pageId) ? pageId : undefined };
}

export function publicationPostsHref(publicationId?: string) {
  return publicationId ? "/dashboard/posts?publication=" + encodeURIComponent(publicationId) : "/dashboard/posts";
}

export function isEditorId(value: string | null): value is string {
  return value !== null && UUID.test(value);
}

/** `goTo` is a block for the editor to open at (a SampleTarget). */
export function publicationEditorHref(publicationId: string, pageId?: string, goTo?: string) {
  const query = new URLSearchParams({ publication: publicationId });
  if (pageId) query.set("page", pageId);
  if (goTo) query.set("goto", goTo);
  return "/editor?" + query;
}

export function welcomeEmailSettingsHref(publicationId: string) {
  return "/dashboard/settings?" + new URLSearchParams({ publication: publicationId, tab: "welcome-email" });
}

export function welcomeEmailEditorHref(publicationId: string, starter?: string) {
  const query = new URLSearchParams({ publication: publicationId, welcome: "1" });
  if (starter) query.set("starter", starter);
  return "/content?" + query;
}

/** The email builder, on one email of an automation. */
export function automationEmailHref(publicationId: string, automationId: string, stepId: string) {
  return "/content?" + new URLSearchParams({ publication: publicationId, automation: automationId, step: stepId });
}

export function publicationWebsiteHref(publicationId: string) {
  return "/dashboard/website?publication=" + encodeURIComponent(publicationId);
}

/** The Email page of this publication, at its reply-to address. */
export function emailSettingsHref(publicationId: string) {
  return "/dashboard/email?" + new URLSearchParams({ publication: publicationId }) + "#reply-to-email";
}
