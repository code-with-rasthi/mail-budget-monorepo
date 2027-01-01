import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { register } from "node:module";
import { publicationSiteUrl, siteHostname } from "./site-host.ts";

// Node needs full file names, and the site lookup is stood in for here: every site exists.
const asModule = (source) => "data:text/javascript," + encodeURIComponent(source);
const stubs = {
  "next/headers": asModule("export const headers = async () => globalThis.requestHeaders;"),
  "./site-api": asModule("export const getSite = async (host) => ({ ok: true, site: { host } });"),
};
register(
  asModule(`const stubs = ${JSON.stringify(stubs)};
export const resolve = (name, context, next) =>
  stubs[name] ? { url: stubs[name], shortCircuit: true }
  : next(name === "next/server" ? name + ".js" : /^\\.(?!.*\\.(ts|js)$)/.test(name) ? name + ".ts" : name, context);`),
);
// Next.js expects this from its own server.
globalThis.AsyncLocalStorage = AsyncLocalStorage;
const { NextRequest } = await import("next/server.js");
const { getRewrittenUrl, unstable_doesMiddlewareMatch: runsProxy } = await import("next/experimental/testing/server.js");
const { config, proxy } = await import("../proxy.ts");
const { requestedSite } = await import("../sites/requested-site.ts");

const root = "mailbudget.app";

/** What the proxy does with a request: "skipped", a status, or the path it is rewritten to. */
function visit(host, path, headers = {}) {
  const url = `https://${host}${path}`;
  if (!runsProxy({ config, url })) return "skipped";
  const response = proxy(new NextRequest(url, { headers: { ...headers, host } }));
  const rewritten = getRewrittenUrl(response);
  return rewritten ? new URL(rewritten).pathname : response.status;
}

test("app hosts and health checks are not sites", () => {
  for (const host of [
    null,
    "mailbudget.app",
    "www.mailbudget.app",
    "app.mailbudget.app",
    "api.mailbudget.app",
    "localhost:3000",
    "127.0.0.1:3000",
    "10.0.3.7",
    "[::1]:3000",
    "web:3000",
  ])
    assert.equal(siteHostname(host, root), null, String(host));
});

test("publication subdomains and custom domains are sites, normalized", () => {
  assert.equal(siteHostname("Jane.MailBudget.app", root), "jane.mailbudget.app");
  assert.equal(siteHostname("jane.localhost:3000", root), "jane.localhost");
  assert.equal(siteHostname("news.janesite.com.", root), "news.janesite.com");
});

test("publication site addresses", () => {
  assert.equal(publicationSiteUrl("jane", "mailbudget.app", false), "https://jane.mailbudget.app");
  assert.equal(publicationSiteUrl("jane", "mailbudget.app", true), "https://jane.mailbudget.app");
  assert.equal(publicationSiteUrl("jane", undefined, true), "http://jane.localhost:3000");
  assert.equal(publicationSiteUrl("jane", undefined, false), "https://jane.mailbudget.app");
});

test("the app's own hosts never show a site", () => {
  for (const host of ["app.mailbudget.app", "mailbudget.app", "localhost:3000"])
    for (const path of ["/sites", "/sites/jane", "/sites/jane.mailbudget.app", "/sites/custom.example.com/about", "/sites/custom.example.com/a.png"])
      assert.equal(visit(host, path), 404, host + path);
  assert.equal(visit("app.mailbudget.app", "/dashboard"), 200);
});

test("site hosts are rewritten, and files are still served as they are", () => {
  for (const host of ["jane.mailbudget.app", "custom.example.com"]) {
    assert.equal(visit(host, "/"), `/sites/${host}`);
    assert.equal(visit(host, "/articles/x"), `/sites/${host}/articles/x`);
    // Another site's address is only a missing page here.
    assert.equal(visit(host, "/sites/evil.example.com"), `/sites/${host}/sites/evil.example.com`);
    for (const path of ["/robots.txt", "/images/photo.png", "/_next/static/app.js"])
      assert.equal(visit(host, path), "skipped", path);
  }
});

test("a site is only shown to requests for its own host, whatever else they claim", async () => {
  const ask = (headers, host) => {
    globalThis.requestHeaders = new Headers(headers);
    return requestedSite(host);
  };
  const refused = { ok: false, code: "site_not_found" };
  const jane = "jane.mailbudget.app";
  assert.deepEqual(await ask({ host: jane }, jane), { ok: true, site: { host: jane } });
  assert.deepEqual(await ask({ host: "Custom.Example.com:443" }, "custom.example.com"), { ok: true, site: { host: "custom.example.com" } });
  assert.deepEqual(await ask({ host: "app.mailbudget.app" }, jane), refused);
  assert.deepEqual(await ask({ host: "custom.example.com" }, jane), refused);
  assert.deepEqual(await ask({}, jane), refused);
  const forged = { "x-forwarded-host": jane, "x-middleware-rewrite": `/sites/${jane}`, "x-matched-path": `/sites/${jane}` };
  assert.deepEqual(await ask({ ...forged, host: "app.mailbudget.app" }, jane), refused);
  assert.equal(visit("app.mailbudget.app", `/sites/${jane}`, forged), 404);
});
