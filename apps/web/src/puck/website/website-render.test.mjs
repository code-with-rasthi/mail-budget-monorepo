import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// The Node test runner does not load Next's TSX, path aliases, or CSS modules.
const jsxRuntime = pathToFileURL(createRequire(import.meta.url).resolve("react/jsx-runtime")).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.conditions.includes("require")) return nextResolve(specifier, context);
    if (specifier === "react/jsx-runtime") {
      const source = `import runtime from ${JSON.stringify(jsxRuntime)};
        export const { jsx, jsxs, Fragment } = runtime;`;
      return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
    }
    const alias = specifier.startsWith("@/");
    if (alias || specifier.startsWith(".")) {
      const base = alias ? new URL("../../", import.meta.url) : context.parentURL;
      const path = new URL(alias ? specifier.slice(2) : specifier, base);
      for (const candidate of [path, new URL(path.href + ".ts"), new URL(path.href + ".tsx")]) {
        if (existsSync(candidate)) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".module.css")) return { format: "module", source: "export default {};", shortCircuit: true };
    if (url.endsWith(".tsx")) return {
      format: "module",
      source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        fileName: new URL(url).pathname,
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
      }).outputText,
      shortCircuit: true,
    };
    return nextLoad(url, context);
  },
});
const [{ EmailForm, VideoCard }, { safeImage }] = await Promise.all([
  import("./widgets.tsx"),
  import("./config.tsx"),
]).finally(() => hooks.deregister());

test("website images fall back for ambiguous relative URLs", () => {
  for (const unsafe of ["/\\example.test", "/\t/example.test"]) {
    assert.equal(safeImage(unsafe), "/editor/landscape.svg");
  }
  for (const safe of ["/cover.png", "https://example.test/cover.png", "data:image/png;base64,AAAA"]) {
    assert.equal(safeImage(safe), safe);
  }
});

test("video cards omit unsafe thumbnail images and keep safe images", () => {
  const render = (thumbnail) => renderToStaticMarkup(createElement(VideoCard, {
    video: { title: "A video", url: "https://youtu.be/abcdefghijk", thumbnail, date: "", duration: "" },
    radius: 8,
    onPlaying() {},
  }));
  for (const unsafe of ["javascript:alert(1)", "data:image/svg+xml,invalid", "/\\example.test", "/\t/example.test"]) {
    assert.doesNotMatch(render(unsafe), /<img\b/);
  }
  for (const safe of ["/cover.png", "https://example.test/cover.png"]) {
    assert.ok(render(safe).includes(`<img loading="lazy" src="${safe}"`));
  }
});

test("subscription forms use safe image icons", () => {
  const render = (icon) => renderToStaticMarkup(createElement(EmailForm, {
    icon, placeholder: "Email", label: "Subscribe", compact: false, showIcon: true,
  }));
  for (const unsafe of ["/\\example.test", "/\t/example.test"]) {
    assert.doesNotMatch(render(unsafe), /<img\b/);
  }
  for (const safe of ["/arrow.svg", "https://example.test/arrow.svg"]) {
    assert.ok(render(safe).includes(`<img src="${safe}"`));
  }
});
