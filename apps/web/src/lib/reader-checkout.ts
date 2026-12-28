import { API_URL, ApiError } from "./api";

export const PLAN_PATH = "/subscribe/plan";
export const DONE_PATH = "/subscribe/done";

/** The plan screen, which brings the reader back to `next` afterwards. */
export const planPath = (next: string) => `${PLAN_PATH}?next=${encodeURIComponent(next)}`;

/** The `next` of the plan screen's address: a path on this website, or null. */
export function nextFrom(search: string): string | null {
  const next = new URLSearchParams(search).get("next");
  if (!next?.startsWith("/")) return null;
  const url = new URL(next, "https://website.invalid");
  return url.origin === "https://website.invalid" && !url.pathname.startsWith("//")
    ? url.pathname + url.search
    : null;
}

export type BillingPeriod = "MONTHLY" | "YEARLY";
/** A plan readers can buy now, as the API publishes it. Prices are whole cents. */
export interface PlanForSale {
  id: string;
  name: string;
  monthlyCents: number;
  yearlyCents: number;
  benefits: string[];
  trialDays: number;
}

/** What this tab knows about a sign-up it has just made. */
export interface ReaderSignup {
  email: string;
  token: string;
  /** Where the website continues, as a free reader or after paying. */
  next: string;
  at: number;
}

const storageKey = (slug: string) => `publinn:reader-checkout:${slug}`;
/** A little under the token's own hour. */
const SIGNUP_LASTS_MS = 55 * 60_000;

export function readSignup(slug: string): ReaderSignup | null {
  try {
    const saved = window.sessionStorage.getItem(storageKey(slug));
    const signup = saved ? (JSON.parse(saved) as ReaderSignup) : null;
    return signup && Date.now() - signup.at < SIGNUP_LASTS_MS ? signup : null;
  } catch {
    return null;
  }
}

/** False when this browser keeps nothing, so the plan screen could not work. */
export function rememberSignup(slug: string, signup: Omit<ReaderSignup, "at">, { signedIn = false } = {}) {
  try {
    const earlier = readSignup(slug);
    // Only an address's first sign-up can be used to pay, so sending the form again keeps it.
    // A signed-in reader's token always can.
    const token = !signedIn && earlier?.email === signup.email ? earlier : { token: signup.token, at: Date.now() };
    const saved: ReaderSignup = { ...signup, token: token.token, at: token.at };
    window.sessionStorage.setItem(storageKey(slug), JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}

export function forgetSignup(slug: string) {
  try {
    window.sessionStorage.removeItem(storageKey(slug));
  } catch {
    // This browser keeps nothing, so there is nothing to forget.
  }
}

/** The signed-in reader of this website, ready for the plan screen. Null when nobody is signed in. */
export async function signedInReader(): Promise<{ email: string; tier: "FREE" | "PAID"; token: string | null } | null> {
  let response: Response;
  try {
    response = await fetch("/subscribe/checkout", { method: "POST" });
  } catch {
    throw new ApiError(0, "network", "We couldn’t connect. Check your connection and try again.");
  }
  if (response.status === 401) return null;
  if (!response.ok) throw new ApiError(response.status, "checkout_failed", "Something went wrong. Please try again.");
  return response.json();
}

async function send<T>(slug: string, path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/v1/public/sites/${encodeURIComponent(slug)}${path}`, {
      credentials: "omit",
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiError(0, "network", "We couldn’t connect. Check your connection and try again.");
  }
  if (response.ok) return (await response.json()) as T;
  const problem = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
  throw new ApiError(
    response.status,
    problem?.code ?? "checkout_failed",
    response.status === 429
      ? "Too many tries. Wait a minute and try again."
      : (response.status < 500 && problem?.message) || "Something went wrong. Please try again.",
  );
}

export const getPlans = async (slug: string) =>
  (await send<{ items: PlanForSale[] }>(slug, "/plans")).items;

export const startCheckout = async (
  slug: string,
  choice: { token: string; planId: string; period: BillingPeriod },
) => (await send<{ url: string }>(slug, "/checkout", choice)).url;

export const isPaid = async (slug: string, token: string) =>
  (await send<{ paid: boolean }>(slug, "/checkout/status", { token })).paid;

export const money = (cents: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);

/** "Yearly", with what it really saves compared with twelve months. */
export function yearlyLabel({ monthlyCents, yearlyCents }: Pick<PlanForSale, "monthlyCents" | "yearlyCents">) {
  const saved = monthlyCents * 12 - yearlyCents;
  if (saved > 0 && saved % monthlyCents === 0) {
    const months = saved / monthlyCents;
    return `Yearly, ${months} ${months === 1 ? "month" : "months"} free`;
  }
  const percent = Math.floor((saved / (monthlyCents * 12)) * 100);
  return percent > 0 ? `Yearly, save ${percent}%` : "Yearly";
}

/** The words around a plan's price. */
export function planOffer(plan: PlanForSale, period: BillingPeriod) {
  const price = money(period === "YEARLY" ? plan.yearlyCents : plan.monthlyCents);
  const cadence = period === "YEARLY" ? "a year" : "a month";
  return plan.trialDays
    ? { price, cadence, action: `Start ${plan.trialDays} free days`, terms: `Then ${price} ${cadence}. Cancel any time.` }
    : { price, cadence, action: "Start now", terms: `${price} ${cadence}. Cancel any time.` };
}
