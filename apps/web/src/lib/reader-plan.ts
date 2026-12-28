import { ApiError } from "./api";

/** Answered by this app on the website's own host, where the reader's cookie lives. */
async function send(path: string, planId: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planId }),
    });
  } catch {
    throw new ApiError(0, "network", "We couldn’t connect. Check your connection and try again.");
  }
  if (response.ok) return response;
  const problem = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
  throw new ApiError(
    response.status,
    problem?.code ?? "plan_change_failed",
    response.status === 401
      ? "You are signed out. Refresh the page and sign in again."
      : response.status === 429
        ? "Too many tries. Wait a minute and try again."
        : problem?.message ?? "Something went wrong. Please try again.",
  );
}

/** Ends the plan after the period the reader paid for. */
export async function cancelPlan(planId: string) {
  await send("/subscribe/cancel", planId);
}

/** The address of Stripe's page to enter another card. */
export const cardPage = async (planId: string) =>
  ((await (await send("/subscribe/card", planId)).json()) as { url: string }).url;

/** Puts the card to use that the reader has just entered on that page. */
export async function saveCard(planId: string) {
  await send("/subscribe/card/saved", planId);
}
