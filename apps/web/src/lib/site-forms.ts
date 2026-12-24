import { API_URL, ApiError, type FieldError } from "./api";

/** formId of each Form block on the published page: { [pageId]: { [blockId]: formId } }. */
export type PublishedForms = Record<string, Record<string, string>>;

/** The forms a visitor can send on the page at `path`. */
export const formsOnPage = (
  website: { pages: { id: string; path: string }[]; forms?: PublishedForms },
  path: string,
): Record<string, string> => {
  const page = website.pages.find((entry) => entry.path === path);
  return (page && website.forms?.[page.id]) || {};
};

/** Repeated with a retry of the same answers, so the API stores them once. */
export function submissionKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const NOT_SENT = "We couldn’t send your message. Please try again.";

/** Sends a visitor's answers from a published website. Throws an ApiError with a message to show. */
export async function submitSiteForm(
  formId: string,
  { values, key, trap }: { values: Record<string, unknown>; key: string; trap?: string },
) {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/v1/public/forms/${encodeURIComponent(formId)}/submissions`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ values, ...(trap ? { trap } : {}) }),
    });
  } catch {
    throw new ApiError(0, "network", NOT_SENT);
  }
  if (response.ok) return;
  const problem = (await response.json().catch(() => null)) as {
    code?: string;
    message?: string;
    fieldErrors?: FieldError[];
  } | null;
  const code = problem?.code ?? "submission_failed";
  const message =
    response.status === 429
      ? "Too many messages were sent just now. Wait a minute and try again."
      : code === "form_closed"
        ? "This form isn’t accepting messages right now."
        : code === "form_not_found"
          ? "This form has changed. Refresh the page and try again."
          : code === "invalid_submission"
            ? "Please check your answers. If this keeps happening, refresh the page."
            : NOT_SENT;
  throw new ApiError(response.status, code, message, problem?.fieldErrors ?? []);
}
