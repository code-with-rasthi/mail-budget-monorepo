import { DEFAULT_EMAIL_TEMPLATE_ID } from "./data.ts";
import type { EmailTemplateSummary } from "./email-templates-api";

/** Settings and the post composer must agree even before a default is saved. */
export function selectEmailTemplate<T extends Pick<EmailTemplateSummary, "id" | "catalogKey">>(
  templates: T[],
  defaultId: string | null,
  websiteKey?: string | null,
) {
  const publicationDefault = templates.find(({ id }) => id === defaultId);
  const companion = websiteKey === "logoipsum"
    ? templates.find(({ catalogKey }) => catalogKey === "logoipsum-newsletter")
    : undefined;
  const selected = publicationDefault ?? companion
    ?? templates.find(({ catalogKey }) => catalogKey === DEFAULT_EMAIL_TEMPLATE_ID)
    ?? templates[0];
  return { publicationDefault, companion, selected };
}
