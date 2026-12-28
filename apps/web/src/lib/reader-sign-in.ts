import { API_URL, ApiError } from "./api";
import { forgetSignup } from "./reader-checkout";

/** Our own page on a published website, where an emailed link leads. */
export const SIGN_IN_PATH = "/subscribe/sign-in";
/** Answered by this app on the website's own host, where the reader's cookie lives. */
const SESSION_PATH = "/subscribe/session";

export const LINK_SENT = "Check your email. If this address is on our list, you’ll find a link to sign in.";

async function send(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError(0, "network", "We couldn’t connect. Check your connection and try again.");
  }
  if (response.ok) return response;
  const problem = (await response.json().catch(() => null)) as { code?: string } | null;
  throw new ApiError(
    response.status,
    problem?.code ?? "sign_in_failed",
    response.status === 429
      ? "Too many tries. Wait a few minutes and try again."
      : response.status === 400
        ? "Enter a valid email address and try again."
        : "Something went wrong. Please try again.",
  );
}

/** Asks for a sign-in link. The answer never says whether the address is known. */
export async function requestSignInLink(
  slug: string,
  input: { email: string; returnTo: string; subscribe?: boolean },
) {
  await send(`${API_URL}/v1/public/sites/${encodeURIComponent(slug)}/sign-in`, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Uses up the link and signs this browser in. Answers where the reader was. */
export async function confirmSignIn(token: string): Promise<string> {
  const response = await send(SESSION_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  return ((await response.json()) as { returnTo: string }).returnTo;
}

/** Signs this browser out, and forgets the sign-up a plan could be bought with. */
export async function signOutReader(slug: string) {
  await send(SESSION_PATH, { method: "DELETE" });
  forgetSignup(slug);
}

/** Stops the publication's emails to the signed-in reader. */
export async function stopEmails() {
  await send("/subscribe/unsubscribe", { method: "POST" });
}

/** The page the visitor is on, to come back to. */
export const currentPage = () => window.location.pathname + window.location.search;
