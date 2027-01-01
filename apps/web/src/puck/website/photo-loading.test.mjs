import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Node cannot load JSX, "@/" imports or CSS modules, so translate them to render the real widgets.
const src = new URL("../../", import.meta.url);
registerHooks({
  resolve(name, context, next) {
    const local = name.startsWith("@/") ? new URL(name.slice(2), src)
      : name.startsWith(".") && context.parentURL?.startsWith(src.href) ? new URL(name, context.parentURL) : undefined;
    const match = local && ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => local.href + end)
      .find((url) => /\.\w+$/.test(url) && existsSync(fileURLToPath(url)));
    return match ? { url: match, shortCircuit: true } : next(name, context);
  },
  load(url, context, next) {
    if (url.endsWith(".css"))
      return { format: "module", shortCircuit: true, source: "export default new Proxy({}, { get: (_, name) => String(name) });" };
    if (!url.startsWith(src.href) || !/\.tsx?$/.test(url)) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { format: "module", shortCircuit: true, source: outputText };
  },
});
const { PostsWidget } = await import("./widgets.tsx");
const { WebsiteEnvironmentContext } = await import("./environment.tsx");
const { ArticleWidget } = await import("../../content/website-blocks.tsx");
const { publishedDemoArticles } = await import("./article-source.ts");
const { websiteStyle } = await import("./model.ts");

const images = (html) => html.match(/<img\b[^>]*>/g) ?? [];
const cards = (props) => images(renderToStaticMarkup(
  h(PostsWidget, { posts: publishedDemoArticles.slice(0, 4), showMeta: true, radius: 4, ...props }),
));

test("every post card keeps its photo lazy, including the lead card", () => {
  for (const props of [
    { layout: "lead-list", cardAppearance: "standard" },
    { layout: "lead-list", cardAppearance: "overlay" },
    { layout: "grid", cardAppearance: "standard" },
    { layout: "grid", cardAppearance: "overlay" },
    { layout: "list" },
    { layout: "image-reveal" },
    { layout: "alternating" },
    { layout: "archive-grid", cardAppearance: "editorial" },
  ]) {
    const photos = cards(props);
    assert.equal(photos.length, 4, props.layout);
    for (const photo of photos) {
      assert.match(photo, /loading="lazy"/);
      assert.doesNotMatch(photo, /fetchpriority/i);
    }
  }
});

test("the article cover loads with the page at high priority", () => {
  const [article] = publishedDemoArticles;
  const html = renderToStaticMarkup(h(WebsiteEnvironmentContext.Provider, { value: { article } },
    h(ArticleWidget, { kind: "cover", id: "cover", style: websiteStyle("ArticleCover"), puck: {} })));
  const photos = images(html);
  assert.equal(photos.length, 1);
  assert.match(photos[0], /loading="eager"/);
  assert.match(photos[0], /fetchpriority="high"/i);
});
