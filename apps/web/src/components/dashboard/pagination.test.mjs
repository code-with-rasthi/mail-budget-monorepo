import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// The Node test runner does not load TSX or CSS modules. Only the pager is rendered.
const require = createRequire(import.meta.url);
const { outputText } = ts.transpileModule(
  readFileSync(new URL("./ui.tsx", import.meta.url), "utf8"),
  { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, esModuleInterop: true } },
);
const exports = {};
runInNewContext(outputText, {
  exports,
  require: (id) => id === "./dashboard.module.css" || id === "./icon" ? {} : require(id),
});

function renderPager(props) {
  return renderToStaticMarkup(createElement(exports.Pagination, { ...props, onChange() {} }));
}

test("the Posts pager keeps its ranges and controls on the first, middle and last pages", () => {
  for (const [page, range, previousDisabled, nextDisabled] of [
    [1, "1–6 of 14", true, false],
    [2, "7–12 of 14", false, false],
    [3, "13–14 of 14", false, true],
  ]) {
    const html = renderPager({ page, total: 14, size: 6 });
    assert.ok(html.includes(range));
    assert.ok(html.includes(`Page ${page} of 3`));
    assert.equal(/<button[^>]* disabled=""[^>]*>Previous<\/button>/.test(html), previousDisabled);
    assert.equal(/<button[^>]* disabled=""[^>]*>Next<\/button>/.test(html), nextDisabled);
  }
});

test("a cursor page uses its row count and can end before the previously reported total", () => {
  const html = renderPager({ page: 2, total: 24, size: 8, itemCount: 3, hasNext: false });
  assert.ok(html.includes("9–11 of 24"));
  assert.match(html, /<button[^>]* disabled=""[^>]*>Next<\/button>/);
});
