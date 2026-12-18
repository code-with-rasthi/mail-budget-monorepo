import { API_URL, ApiError, type FieldError } from "./api";

const sessionKey = (slug: string) => `budgetly:subscriber-onboarding:${slug}`;

export function rememberOnboardingSignup(slug: string, token: string | null) {
  try {
    if (token) window.sessionStorage.setItem(sessionKey(slug), token);
    else window.sessionStorage.removeItem(sessionKey(slug));
  } catch {
    // A storage restriction should not interrupt signup.
  }
}

function signupToken(slug: string) {
  try {
    return window.sessionStorage.getItem(sessionKey(slug));
  } catch {
    return null;
  }
}

export async function submitSubscriberOnboarding(slug: string, values: Record<string, unknown>) {
  const token = signupToken(slug);
  if (!token)
    throw new ApiError(
      401,
      "missing_onboarding_session",
      "Start from the subscription form to save your preferences.",
    );

  const response = await fetch(
    API_URL + "/v1/public/sites/" + encodeURIComponent(slug) + "/subscribe/onboarding",
    {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, values }),
    },
  );
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as {
      code?: string;
      message?: string;
      fieldErrors?: FieldError[];
    } | null;
    throw new ApiError(
      response.status,
      problem?.code ?? "onboarding_failed",
      problem?.message ?? "We couldn’t save your preferences. Please try again.",
      problem?.fieldErrors ?? [],
    );
  }
  if (signupToken(slug) === token) rememberOnboardingSignup(slug, null);
}
