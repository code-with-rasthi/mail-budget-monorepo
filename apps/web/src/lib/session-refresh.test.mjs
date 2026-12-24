import test from "node:test";
import assert from "node:assert/strict";
import { refreshSession } from "./session-refresh.ts";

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
