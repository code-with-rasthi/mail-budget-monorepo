import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { refreshSession } from "./session-refresh.ts";
import { keepsLoginForm, otherAccountMessage, signInAgainHref } from "./sign-in-again.ts";

/** Stands in for the API: each answer waits a moment, so calls can overlap. */
function serve(t, status) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (status === "offline") throw new TypeError("Failed to fetch");
    return new Response(null, { status });
  });
  return calls;
}

test("requests that expire together share one renewal", async (t) => {
  const calls = serve(t, 200);
  const results = await Promise.all([1, 2, 3, 4].map(() => refreshSession("https://api.test")));
  assert.deepEqual(results, ["renewed", "renewed", "renewed", "renewed"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.test/v1/auth/refresh");
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(calls[0].init.keepalive, true);
});

test("the next expiry renews again", async (t) => {
  const calls = serve(t, 200);
  await refreshSession("https://api.test");
  await refreshSession("https://api.test");
  assert.equal(calls.length, 2);
});

test("only a 401 means signed out", async (t) => {
  for (const [status, expected] of [[401, "signed-out"], [429, "unavailable"], [502, "unavailable"], ["offline", "unavailable"]]) {
    serve(t, status);
    assert.equal(await refreshSession("https://api.test"), expected);
    t.mock.restoreAll();
  }
});

const params = (href) => new URL(href, "https://app.test").searchParams;

test("signing in again keeps the login form open and comes back to the same page", () => {
  const link = params(signInAgainHref("/dashboard/subscribers?a=1&b=2"));
  assert.equal(keepsLoginForm(link), true);
  assert.equal(link.get("next"), "/dashboard/subscribers?a=1&b=2");
});

test("ordinary visits still send signed-in people on", () => {
  assert.equal(keepsLoginForm(params("/login")), false);
  assert.equal(keepsLoginForm(params("/login?next=%2Fdashboard%2Fsubscribers")), false);
  assert.equal(keepsLoginForm(params("/login?again=0")), false);
});

test("a failed Google sign-in keeps its message on screen", () => {
  assert.equal(keepsLoginForm(params("/login?error=access_denied")), true);
});

test("the subscriber transfer dialogs use the sign-in-again link", () => {
  const dialog = readFileSync(new URL("../components/dashboard/subscriber-transfers.tsx", import.meta.url), "utf8");
  assert.match(dialog, /href=\{signInAgainHref\("\/dashboard\/subscribers"\)\}/);
  assert.doesNotMatch(dialog, /\/login\?next=/);
});

test("a tab does not carry on as someone else", () => {
  const ada = { id: "1", email: "ada@example.test" };
  assert.equal(otherAccountMessage(ada, { ...ada }), undefined);
  assert.match(otherAccountMessage(ada, { id: "2", email: "ben@example.test" }), /signed in as ben@example\.test.*as ada@example\.test/);
});
