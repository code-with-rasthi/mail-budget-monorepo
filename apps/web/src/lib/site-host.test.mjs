import test from "node:test";
import assert from "node:assert/strict";
import { publicationSiteUrl, siteHostname } from "./site-host.ts";

const root = "mailbudget.app";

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
