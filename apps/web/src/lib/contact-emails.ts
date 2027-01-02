import { API_URL, ApiError } from "./api";

/** Reads the secret from an emailed link, …#token=… Empty if the link is broken. */
export function receiverTokenFromHash(hash: string): string {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token") ?? "";
  return /^[A-Za-z0-9_.-]{20,200}$/.test(token) ? token : "";
}

const routes = {
  confirm: "form-receivers/confirm",
  stop: "form-receivers/stop",
  /** A visitor asked for emails in a form that starts an automation. */
  emails: "automation-confirmations",
};
export type EmailLinkAction = keyof typeof routes;

/** Presses the button of an emailed link, without a sign-in and without cookies. */
export async function sendReceiverLink(action: EmailLinkAction, token: string) {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/v1/public/${routes[action]}`, {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
  } catch {
    throw new ApiError(0, "network", "We couldn’t reach Publinn. Check your connection and try again.");
  }
  const body = (await response.json().catch(() => null)) as {
    code?: string;
    publicationName?: string;
  } | null;
  if (!response.ok)
    throw new ApiError(
      response.status,
      body?.code ?? "error",
      response.status === 429
        ? "Too many attempts. Wait a minute and try again."
        : "Something went wrong. Please try again.",
    );
  return body?.publicationName ?? "";
}
