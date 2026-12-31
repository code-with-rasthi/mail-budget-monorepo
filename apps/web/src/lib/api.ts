import { refreshSession } from "./session-refresh.ts";

/**
 * Small client for the Publinn API (apps/api). The session lives in
 * HttpOnly cookies set by the API, so every request sends credentials, and a
 * 401 is retried once after swapping the refresh cookie for fresh tokens.
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(
  /\/$/,
  "",
);

export interface FieldError {
  path: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: FieldError[];
  /** With `version_conflict`: the document as the API has it now. */
  readonly current?: unknown;
  /** What else the API said about the problem, such as `currentRevision` or `issues`. */
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    fieldErrors: FieldError[] = [],
    current?: unknown,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.current = current;
    this.details = details;
  }
  /** The first message for one form field, if the API sent one. */
  field(path: string) {
    return this.fieldErrors.find((e) => e.path === path)?.message;
  }
}

// Routes where a 401 means "wrong credentials" or "no session", not "token expired".
const NO_REFRESH = ["/auth/login", "/auth/signup", "/auth/refresh", "/auth/logout"];

export async function api<T>(
  path: string,
  { method = "GET", body, headers }: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const send = () =>
    fetch(API_URL + "/v1" + path, {
      method,
      credentials: "include",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res: Response;
  try {
    res = await send();
    if (res.status === 401 && !NO_REFRESH.includes(path)) {
      const session = await refreshSession(API_URL);
      if (session === "renewed") res = await send();
      // Don't report a 401 for this: callers would send the person to the login page.
      if (session === "unavailable") throw new Error("Couldn't renew the session");
    }
  } catch {
    throw new ApiError(
      0,
      "network",
      "We couldn’t reach Publinn. Check your connection and try again.",
    );
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // The general limiter has no useful message; a limit with its own code does.
    if (res.status === 429 && (!data?.code || data.code === "rate_limited"))
      throw new ApiError(429, "rate_limited", "Too many attempts. Wait a minute and try again.");
    throw new ApiError(
      res.status,
      data?.code ?? "error",
      data?.message ?? "Something went wrong. Please try again.",
      Array.isArray(data?.fieldErrors) ? data.fieldErrors : [],
      data?.details?.current,
      data?.details ?? {},
    );
  }
  return data as T;
}

export interface MePublication {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  onboardingCompletedAt: string | null;
  role: string;
}
export interface Me {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  emailVerified: boolean;
  hasPassword: boolean;
  providers: string[];
  publications: MePublication[];
}

/** Only same-site relative paths, so `?next=` can't send people to another site. */
export function safeNext(value: string | null | undefined, fallback = "/dashboard") {
  return value && /^\/(?![/\\])/.test(value) ? value : fallback;
}

/** Where a signed-in user belongs: onboarding until one publication is set up. */
export function homeFor(me: Me, next: string) {
  return isInvitationPath(next) || me.publications.some((p) => p.onboardingCompletedAt)
    ? next
    : "/onboarding?next=" + encodeURIComponent(next);
}

export function isInvitationPath(path: string) {
  return /^\/invitations\/[A-Za-z0-9_-]{20,200}$/.test(path);
}
