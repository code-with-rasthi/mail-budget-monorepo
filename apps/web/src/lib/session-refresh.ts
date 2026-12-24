/** What came of renewing the session: "unavailable" means try later, not signed out. */
export type RefreshResult = "renewed" | "signed-out" | "unavailable";

const LOCK = "publinn-session-refresh";
const TIMEOUT_MS = 15_000;

let pending: Promise<RefreshResult> | null = null;

/**
 * Swaps the refresh cookie for fresh tokens. A refresh token works once, so requests that
 * expire together share one renewal, and tabs take turns: each then sends the newest cookie.
 */
export function refreshSession(apiUrl: string): Promise<RefreshResult> {
  pending ??= takeTurn(() => renew(apiUrl)).finally(() => {
    pending = null;
  });
  return pending;
}

async function takeTurn(run: () => Promise<RefreshResult>): Promise<RefreshResult> {
  // Missing in old browsers and on plain http; one renewal per tab still holds there.
  const locks = globalThis.navigator?.locks;
  return locks ? await locks.request(LOCK, run) : run();
}

async function renew(apiUrl: string): Promise<RefreshResult> {
  try {
    const res = await fetch(apiUrl + "/v1/auth/refresh", {
      method: "POST",
      credentials: "include",
      keepalive: true, // leaving the page must not lose the new cookie: the old one is used up
      signal: AbortSignal.timeout(TIMEOUT_MS), // a stuck request must not hold up other tabs
    });
    if (res.ok) return "renewed";
    return res.status === 401 ? "signed-out" : "unavailable";
  } catch {
    return "unavailable";
  }
}
