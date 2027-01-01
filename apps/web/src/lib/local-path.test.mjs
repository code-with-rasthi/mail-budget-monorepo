import test from "node:test";
import assert from "node:assert/strict";
import { safeNext } from "./local-path.ts";

test("a browser reads these paths as another website", () => {
  for (const path of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\\evil.example", "//evil.example"])
    assert.equal(new URL(path, "https://app.test").origin, "https://evil.example");
});

test("`next` keeps paths on this website", () => {
  for (const path of ["/", "/dashboard", "/dashboard?x=1#y", "/onboarding?next=%2Fdashboard%3Fa%3D1", "/posts?url=https://a.test//b"])
    assert.equal(safeNext(path), path);
  assert.equal(safeNext("/a/../dashboard"), "/dashboard");
});

test("`next` never leads to another website", () => {
  for (const bad of [
    "/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\\evil.example", "//evil.example",
    "/a/..//evil.example", "/.//evil.example", "/%2e%2e//evil.example", "https://evil.example",
    "javascript:alert(1)", "/a\u0000", "/\t/[bad", "//[bad", "dashboard", "", null, undefined,
  ]) {
    assert.equal(safeNext(bad), "/dashboard", JSON.stringify(bad));
    assert.equal(safeNext(bad, "/"), "/", JSON.stringify(bad));
  }
});

test("a tab hidden in the address is caught once the address is read", () => {
  for (const bad of ["/%09/evil.example", "/%0A/evil.example", "/%0d/evil.example"]) {
    assert.equal(safeNext(new URLSearchParams("next=" + bad).get("next")), "/dashboard");
    // Still encoded, it is an ordinary path: browsers don't decode it.
    assert.equal(new URL(safeNext(bad), "https://app.test").origin, "https://app.test");
  }
});
