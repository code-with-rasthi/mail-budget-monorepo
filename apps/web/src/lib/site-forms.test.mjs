import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// Node can't run api.ts (it only strips types), so its two exports are stood in for here.
const api = `export const API_URL = "http://api.test";
export class ApiError extends Error {
  constructor(status, code, message, fieldErrors = []) {
    super(message);
    Object.assign(this, { status, code, fieldErrors });
  }
}`;
const asModule = (source) => "data:text/javascript," + encodeURIComponent(source);
register(
  asModule(`export const resolve = (name, context, next) => name === "./api"
    ? { url: ${JSON.stringify(asModule(api))}, shortCircuit: true }
    : next(name, context);`),
);
const { formsOnPage, submissionKey, submitSiteForm } = await import("./site-forms.ts");
const { receiverTokenFromHash, sendReceiverLink } = await import("./contact-emails.ts");

/** Answers the next request with `status` and `body`, and returns what was sent. */
function reply(t, status, body) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, ...init, body: JSON.parse(init.body) });
    if (!status) throw new TypeError("offline");
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  });
  return calls;
}
const send = (trap) => submitSiteForm("form/1", { values: { a: "Hi" }, key: "k".repeat(32), trap });

test("a page gets only its own forms", () => {
  const website = {
    pages: [{ id: "p1", path: "/" }, { id: "p2", path: "/contact" }],
    forms: { p2: { block: "form" } },
  };
  assert.deepEqual(formsOnPage(website, "/contact"), { block: "form" });
  assert.deepEqual(formsOnPage(website, "/"), {});
  assert.deepEqual(formsOnPage(website, "/gone"), {});
  assert.deepEqual(formsOnPage({ pages: website.pages }, "/contact"), {});
});

test("each new message has its own key", () => {
  assert.match(submissionKey(), /^[0-9a-f]{32}$/);
  assert.notEqual(submissionKey(), submissionKey());
});

test("sends the answers without the visitor's cookies", async (t) => {
  const calls = reply(t, 201, {});
  await send("");
  await send("spam");
  assert.ok(calls[0].url.endsWith("/v1/public/forms/form%2F1/submissions"));
  assert.equal(calls[0].credentials, "omit");
  assert.equal(calls[0].headers["Idempotency-Key"], "k".repeat(32));
  assert.deepEqual(calls[0].body, { values: { a: "Hi" } });
  assert.equal(calls[1].body.trap, "spam");
});

for (const [status, code, message] of [
  [429, "rate_limited", /Wait a minute/],
  [409, "form_closed", /isn’t accepting/],
  [404, "form_not_found", /Refresh the page/],
  [400, "invalid_submission", /check your answers/],
  [500, "internal", /couldn’t send/],
  [0, "network", /couldn’t send/],
])
  test(`the visitor reads what went wrong: ${code}`, async (t) => {
    reply(t, status, { code, message: "internal detail" });
    await assert.rejects(send(), (problem) => {
      assert.equal(problem.status, status);
      assert.match(problem.message, message);
      return true;
    });
  });

test("reads the secret of an emailed link, and refuses broken ones", () => {
  const confirm = "Ab3_-".repeat(9);
  const stop = "0b8f0c1e-3a44-4a55-9a66-1b2c3d4e5f60." + confirm;
  for (const token of [confirm, stop]) assert.equal(receiverTokenFromHash("#token=" + token), token);
  for (const hash of ["", "#", "#token=", "#token=short", "#other=" + confirm, `#token=${confirm}%20x`])
    assert.equal(receiverTokenFromHash(hash), "");
});

test("the emailed link's button answers with the publication, or why it failed", async (t) => {
  const calls = reply(t, 200, { publicationName: "News" });
  assert.equal(await sendReceiverLink("confirm", "t"), "News");
  assert.ok(calls[0].url.endsWith("/v1/public/form-receivers/confirm"));
  assert.equal(calls[0].credentials, "omit");
  reply(t, 204);
  assert.equal(await sendReceiverLink("stop", "t"), "");
  reply(t, 400, { code: "receiver_link_invalid" });
  await assert.rejects(sendReceiverLink("stop", "t"), { status: 400, code: "receiver_link_invalid" });
  reply(t, 429, {});
  await assert.rejects(sendReceiverLink("stop", "t"), /Wait a minute/);
});

test("confirming a form's emails sends only the secret, without cookies or a referrer", async (t) => {
  const calls = reply(t, 200, { confirmed: true });
  await sendReceiverLink("emails", "secret");
  assert.ok(calls[0].url.endsWith("/v1/public/automation-confirmations"));
  assert.deepEqual([calls[0].method, calls[0].credentials, calls[0].referrerPolicy, calls[0].body], ["POST", "omit", "no-referrer", { token: "secret" }]);
  reply(t, 400, { code: "confirmation_invalid" });
  await assert.rejects(sendReceiverLink("emails", "secret"), { status: 400 });
});
