import test from "node:test";
import assert from "node:assert/strict";
import { fromThisSite } from "./from-this-site.ts";

const asked = (host, origin) => fromThisSite({ headers: new Headers({ host, ...(origin && { origin }) }) });

test("a website only changes its own reader's session", () => {
  assert.equal(asked("ada.publinn.com", "https://ada.publinn.com"), true);
  assert.equal(asked("news.example", "https://news.example"), true);
  // Another writer's website is "same-site" for browsers, and still refused.
  assert.equal(asked("ada.publinn.com", "https://evil.publinn.com"), false);
  assert.equal(asked("ada.publinn.com", "https://ada.publinn.com:8443"), false);
  assert.equal(asked("ada.publinn.com", "null"), false);
  assert.equal(asked("ada.publinn.com"), false);
});
