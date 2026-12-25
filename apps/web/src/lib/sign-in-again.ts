import type { Me } from "./api";

/** Some actions need a recent sign-in. This opens the login form even for someone who is signed in. */
export const signInAgainHref = (next: string) => "/login?again=1&next=" + encodeURIComponent(next);

/** A failed Google sign-in also keeps the form open, so its message can be read. */
export function keepsLoginForm(params: Pick<URLSearchParams, "get">) {
  return params.get("again") === "1" || !!params.get("error");
}

/** Every tab shares one session, so signing in elsewhere can change who this tab acts as. */
export function otherAccountMessage(expected: Pick<Me, "id" | "email">, current: Pick<Me, "id" | "email">) {
  if (current.id === expected.id) return undefined;
  return `You’re now signed in as ${current.email}. Sign in as ${expected.email} to continue here, or reload this page.`;
}
