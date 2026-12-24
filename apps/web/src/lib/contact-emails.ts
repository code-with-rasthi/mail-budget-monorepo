import { API_URL, ApiError } from "./api";

/** Reads the secret from an emailed link, …#token=… Empty if the link is broken. */
export function receiverTokenFromHash(hash: string): string {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token") ?? "";
  return /^[A-Za-z0-9_.-]{20,200}$/.test(token) ? token : "";
}

/** Presses the button of an emailed link, without a sign-in. */
export async function sendReceiverLink(action: "confirm" | "stop", token: string) {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/v1/public/form-receivers/${action}`, {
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
