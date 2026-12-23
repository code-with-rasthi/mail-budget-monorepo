import test from "node:test";
import assert from "node:assert/strict";
import { resetTokenFromHash } from "./password-reset.ts";

const token = "Ab3_-".repeat(9);

test("reads the token from the link's fragment", () => {
  assert.equal(resetTokenFromHash("#token=" + token), token);
  assert.equal(resetTokenFromHash("#utm=1&token=" + token), token);
});

test("a broken link has no token", () => {
  for (const hash of ["", "#", "#token=", "#token=short", "#other=" + token, "#token=" + token + "%20x"])
    assert.equal(resetTokenFromHash(hash), "");
});
