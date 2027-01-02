import test from "node:test";
import assert from "node:assert/strict";
import { articlePaywall, paywallPadding } from "../../puck/website/article-paywall.ts";
import { paddingShorthand } from "../../puck/shared/padding.ts";
import { ACCOUNT_PANEL, MY_ACCOUNT } from "./my-account-model.ts";
import { publicationEditorHref, publicationEditorTarget } from "../../lib/editor-routes.ts";
import { openPanels } from "./phone-panels.ts";
import {
  defaultModalAppearance, defaultSignInModal, modalAppearance, normalizeSignInModal, restoreBrowserSignInModal, saveSignInModal,
  signInModalFromHeader, signInModalWorkspaceKey, SIGN_IN_FORM,
} from "./sign-in-modal-model.ts";
import { readFileSync, readFileSync as readLogoipsumAsset } from "node:fs";
import ts from "typescript";
import { FIELDS_SHOWN_ELSEWHERE, isOnOff, switchedOn } from "./puck-field-values.ts";
import { articleSourceOptions } from "../../puck/website/article-source.ts";
import { logoipsumTemplate } from "../../puck/website/templates/logoipsum/template.ts";
import { avenueTemplate } from "../../puck/website/templates/avenue/template.ts";
import { dailyEditTemplate } from "../../puck/website/templates/daily-edit/template.ts";
import { legacyLogoipsumArticle } from "../../puck/website/templates/logoipsum/article.ts";
import {
  findLogoipsumDemoArticle, logoipsumDemoArticleHref, logoipsumDemoArticles,
} from "../../puck/website/templates/logoipsum/article-preview.ts";
import { pageCssError } from "../../puck/website/page-custom-css.ts";
import {
  logoipsumTemplateVersion,
  needsLogoipsumHomeUpdate,
  updateLogoipsumAboutDraft,
  updateLogoipsumDraft,
  updateLogoipsumHighlights,
  updateLogoipsumHome,
} from "../../puck/website/templates/logoipsum/draft-update.ts";
import { boxStyle } from "../../puck/website/box-style.ts";
import {
  pageShowsSitePart,
  pageSitePartAttributes,
  setPageSitePartVisibility,
} from "../../puck/website/page-site-parts.ts";
import {
  createTemplateRegistry,
  createWebsiteCopy,
  rebindTemplatePageLinks,
  templatePageTargets,
  upgradeTemplateWorkspace,
  websiteSectionCatalog,
} from "../../puck/website/templates/template-model.ts";
import {
  createWebsiteCopiesRepository,
  saveWebsiteSwitch,
  WEBSITE_COPIES_KEY,
} from "./website-copies.ts";

test("the sign-in modal starts with a heading and one required form", () => {
  const draft = defaultSignInModal();
  assert.deepEqual(draft.content.map((block) => block.type), ["Heading", SIGN_IN_FORM]);
  assert.deepEqual(normalizeSignInModal(draft), draft);

  draft.content = [];
  assert.deepEqual(normalizeSignInModal(draft).content.map((block) => block.type), [SIGN_IN_FORM]);
});

test("sign-in modal drafts preserve authored elements and appearance with a single form", () => {
  const draft = defaultSignInModal();
  const [heading, form] = draft.content;
  heading.props.text = "Welcome back";
  draft.content = [form, heading, form];
  draft.root.props.appearance = { ...draft.root.props.appearance, width: 520, radius: 12 };

  const restored = normalizeSignInModal(JSON.parse(JSON.stringify(draft)));
  assert.deepEqual(restored.content, [form, heading]);
  assert.deepEqual(restored.root.props.appearance, draft.root.props.appearance);
  assert.notEqual(signInModalWorkspaceKey(workspace(), "a"), signInModalWorkspaceKey(workspace(), "b"));
});

test("sign-in form styling survives a draft reload and older drafts get styling defaults", () => {
  const draft = defaultSignInModal();
  const [, form] = draft.content;
  const legacy = normalizeSignInModal({
    ...draft,
    content: [{ type: SIGN_IN_FORM, props: { id: form.props.id, name: form.props.name } }],
  });
  assert.deepEqual(legacy.content, [form]);

  form.props = {
    ...form.props,
    label: "Email me a sign-in link",
    placeholder: "Your email",
    font: "Georgia",
    layout: "inline",
    theme: { ...form.props.theme, background: "#F7FAFF", buttonRadius: 18 },
    hover: { enabled: true, duration: 200, background: "#0A4260" },
    style: { ...form.props.style, padding: 16, responsive: { mobile: { padding: 8 } } },
  };
  const restored = normalizeSignInModal(JSON.parse(JSON.stringify(draft)));
  assert.deepEqual(restored.content[1], form);
});

test("editor query identifies the publication and requested page separately from local drafts", () => {
  const publicationId = "00000000-0000-4000-8000-000000000001";
  const pageId = "00000000-0000-4000-8000-000000000002";
  const href = publicationEditorHref(publicationId, pageId);
  assert.deepEqual(publicationEditorTarget(new URLSearchParams(href.split("?")[1])), { publicationId, pageId });
  assert.deepEqual(publicationEditorTarget(new URLSearchParams({ publication: publicationId, page: "unknown" })), { publicationId, pageId: undefined });
  // A link from the publish warning also names the block to open, which may be in the shared header or footer.
  const toBlock = new URLSearchParams(publicationEditorHref(publicationId, undefined, "part:footer#copyright").split("?")[1]);
  assert.deepEqual(publicationEditorTarget(toBlock), { publicationId, pageId: undefined });
  assert.equal(toBlock.get("goto"), "part:footer#copyright");
  assert.equal(publicationEditorTarget(new URLSearchParams({ local: "1", publication: publicationId })), null);
  assert.equal(publicationEditorTarget(new URLSearchParams("publication=unknown")), null);
});

function registryFixture(id = "cloudline") {
  const document = (name) => ({
    root: { props: { title: name, background: "#FFFFFF" } },
    content: [
      {
        type: "Section",
        props: { id: `${name}-section`, name, style: {}, content: [] },
      },
    ],
  });
  const home = document("home"),
    about = document("about"),
    header = document("header"),
    footer = document("footer");
  home.content[0].props.content = [
    {
      type: "Menu",
      props: {
        id: "menu",
        name: "Navigation",
        style: {},
        items: [
          { label: "About", href: "", pageId: "about" },
          { label: "Subscribe", href: "#subscribe" },
          { label: "Footer", href: "#footer-copy" },
        ],
      },
    },
  ];
  footer.content[0].props.anchor = "subscribe";
  footer.content[0].props.content = [
    {
      type: "Text",
      props: {
        id: "footer-copy",
        name: "Footer copy",
        text: "Footer",
        style: {},
      },
    },
  ];
  home.zones = {
    "home-section:legacy": [
      {
        type: "Text",
        props: { id: "legacy-text", name: "Legacy", text: "Keep", style: {} },
      },
    ],
  };
  return {
    id,
    aliases: id === "cloudline" ? ["flywill"] : [],
    version: 1,
    name: id,
    description: `${id} design`,
    tone: "blue",
    previewHref: `/templates/${id}`,
    pages: [
      { id: "home", name: "Home", path: "/", data: home },
      { id: "about", name: "About", path: "/about", data: about },
    ],
    layouts: [{ id: "blank", name: "Blank", data: document("blank") }],
    parts: { header, footer },
    articleTemplate: document("article"),
    presets: [{ id: "hero", name: "Hero", blocks: home.content }],
    sections: [
      {
        id: "hero",
        name: "Hero",
        category: "Heroes",
        description: "A hero",
        preview: `/${id}.svg`,
        blocks: home.content,
      },
    ],
    assets: [{ id: "logo", name: "Logo", src: `/${id}/logo.svg` }],
    blockDefaults: { Logo: { src: `/${id}/logo.svg` } },
  };
}

test("all starter website catalogs include one editable Account widget in the shared header", () => {
  for (const key of ["cloudline", "logoipsum", "aera", "forma", "avenue", "daily-edit"]) {
    const source = new URL(`../../../../api/prisma/catalog/${key}.json`, import.meta.url);
    const { website } = JSON.parse(readLogoipsumAsset(source, "utf8"));
    const blocks = logoipsumNodes(website.parts.header).filter(({ type }) => type === "Account");
    assert.equal(blocks.length, 1, key);
    assert.equal(blocks[0].props.signInLabel, "Sign in", key);
    assert.equal(blocks[0].props.accountLabel, "My account", key);
    assert.equal(validDocument(website.parts.header), true, key);
  }
});

test("built-in website article lists and carousels use the shared demo source", () => {
  for (const key of ["cloudline", "logoipsum", "aera", "forma", "avenue", "daily-edit"]) {
    const source = new URL(`../../../../api/prisma/catalog/${key}.json`, import.meta.url);
    const { website } = JSON.parse(readLogoipsumAsset(source, "utf8"));
    const blocks = [...website.pages.map(({ data }) => data), website.parts.articleLayout]
      .flatMap(logoipsumNodes)
      .filter(({ type, props }) => type === "Posts" || (type === "Carousel" && props.source === "posts"));
    assert.ok(blocks.length, key);
    for (const { props } of blocks) {
      assert.equal(props.dataSource, "shared-demo", `${key}: ${props.name}`);
    }
  }
});

test("Avenue copies keep editable hero settings and independent page links", () => {
  const newsletter = { root: { props: {} }, content: [] };
  const first = createWebsiteCopy(avenueTemplate, newsletter, "avenue-first");
  const second = createWebsiteCopy(avenueTemplate, newsletter, "avenue-second");
  const carousels = first.pages.flatMap(({ data }) => logoipsumNodes(data))
    .filter(({ type }) => type === "Carousel");
  assert.equal(carousels.length, 1);
  assert.equal(carousels[0].props.settings.layout, "arc");
  carousels[0].props.settings.startingSlide = 4;
  const untouched = logoipsumNodes(second.pages[0].data).find(({ type }) => type === "Carousel");
  assert.equal(untouched.props.settings.startingSlide, 2);
  assert.notEqual(carousels[0].props.id, untouched.props.id);
  const menu = logoipsumNodes(first.parts.header).find(({ type }) => type === "Menu");
  assert.equal(menu.props.items.find(({ href }) => href === "/newsletter").pageId,
    first.pages.find(({ path }) => path === "/newsletter").id);
});

test("Avenue's shared signup keeps the reference heading and four editable photo pairs", () => {
  const band = avenueTemplate.parts.footer.content.find(({ props }) => props.anchor === "subscribe");
  const blocks = logoipsumNodes({ content: [band] });
  const heading = blocks.find(({ type }) => type === "Heading");
  assert.equal(heading.props.text.replaceAll("\n", " "), "Subscribe to our newsletter and stay up to date with what matters.");
  assert.equal(heading.props.style.fontSize, 64);

  const photos = blocks.filter(({ type }) => type === "Image");
  assert.deepEqual(photos.map(({ props }) => props.src),
    ["top-left", "top-right", "bottom-left", "bottom-right"].map((corner) =>
      `/templates/avenue/signup/${corner}.png`));
  assert.ok(photos.every(({ props }) => props.loading === "lazy" && props.style.alt === ""));
  assert.equal(blocks.filter(({ type }) => type === "SubscribeForm").length, 1);
});

test("Daily Edit copies keep independent shared parts, archive and service controls", () => {
  const emptyNewsletter = { root: { props: {} }, content: [] };
  const first = createWebsiteCopy(dailyEditTemplate, emptyNewsletter, "daily-first");
  const second = createWebsiteCopy(dailyEditTemplate, emptyNewsletter, "daily-second");
  const archive = (copy) => logoipsumNodes(copy.pages.find(({ path }) => path === "/newsletter").data)
    .find(({ type }) => type === "Posts");
  assert.equal(archive(first).props.layout, "alternating");
  assert.ok(archive(first).props.archive.showSearch && archive(first).props.archive.showLoadMore);
  archive(first).props.archive.initialCount = 5;
  assert.equal(archive(second).props.archive.initialCount, 10);
  assert.notEqual(archive(first).props.id, archive(second).props.id);

  const firstForm = logoipsumNodes(first.pages.find(({ path }) => path === "/services").data)
    .find(({ type }) => type === "Form");
  assert.deepEqual(firstForm.props.fields.map(({ type }) => type), ["text", "email", "select", "textarea"]);
  const footer = logoipsumNodes(second.parts.footer);
  assert.ok(footer.some(({ type, props }) => type === "Heading" && props.text === "Good mornings start with a good read."));
  assert.ok(footer.some(({ type }) => type === "SubscribeForm"));
  assert.ok(logoipsumNodes(second.articleTemplate).some(({ type }) => type === "ArticleBody"));
});

test("Website registry isolates template masters, scopes presets/assets and resolves legacy aliases", () => {
  const source = registryFixture(),
    other = registryFixture("editorial");
  const registry = createTemplateRegistry([source, other]);
  assert.deepEqual(
    registry.list().map((item) => item.id),
    ["cloudline", "editorial"],
  );
  assert.equal(registry.get("flywill"), registry.get("cloudline"));
  assert.equal(registry.get("missing"), undefined);
  source.parts.header.root.props.title = "External mutation";
  assert.equal(registry.get("cloudline").parts.header.root.props.title, "header");
  assert.throws(() => {
    registry.get("cloudline").pages[0].data.root.props.title = "Mutation";
  }, TypeError);
  assert.notEqual(registry.get("cloudline").assets[0].src, registry.get("editorial").assets[0].src);
  assert.equal(registry.get("editorial").sections[0].id, "hero");
  assert.throws(() => createTemplateRegistry([registryFixture(), registryFixture()]), /unique/);
  assert.throws(
    () => createTemplateRegistry([registryFixture(), registryFixture("flywill")]),
    /unique/,
  );
  const invalid = registryFixture("invalid");
  invalid.layouts = [];
  assert.throws(() => createTemplateRegistry([invalid]), /blank/);
});

test("section catalog lists sections from all designs with unique IDs and the active design first", () => {
  const registry = createTemplateRegistry([registryFixture(), registryFixture("editorial")]);
  const catalog = websiteSectionCatalog(registry.list(), "editorial");
  assert.deepEqual(catalog.map((item) => item.id), ["editorial/hero", "cloudline/hero"]);
  assert.equal(catalog[0].templateName, registry.get("editorial").name);
  assert.equal(registry.get("cloudline").sections[0].id, "hero");
});

test("section links find the destination page by path when imported from another design", () => {
  const origin = registryFixture();
  const target = { id: "owned", path: origin.pages[0].path, templatePageId: "different-home" };
  const sourceId = origin.pages[0].id;
  assert.equal(templatePageTargets(origin, [target])[sourceId], undefined);
  assert.equal(templatePageTargets(origin, [target], true)[sourceId], "owned");
});

test("Website copies detach pages, shared parts, defaults and article layouts; rebind IDs and links", () => {
  const registry = createTemplateRegistry([registryFixture()]),
    master = registry.get("cloudline"),
    newsletter = { root: { props: {} }, content: [] };
  const first = createWebsiteCopy(master, newsletter, "copy-a"),
    second = createWebsiteCopy(master, newsletter, "copy-b");
  assert.equal(validWorkspace(first), true);
  assert.equal(first.templateVersion, 1);
  assert.equal(first.activeView, `page:${first.pages[0].id}`);
  assert.notEqual(first.pages[0].id, second.pages[0].id);
  assert.notEqual(
    first.pages[0].data.content[0].props.id,
    second.pages[0].data.content[0].props.id,
  );
  const links = first.pages[0].data.content[0].props.content[0].props.items;
  assert.equal(links[0].pageId, first.pages[1].id);
  assert.equal(links[1].href, "#subscribe");
  assert.equal(links[2].href, `#${first.parts.footer.content[0].props.content[0].props.id}`);
  assert.equal(
    Object.keys(first.pages[0].data.zones)[0],
    `${first.pages[0].data.content[0].props.id}:legacy`,
  );
  first.pages[0].data.root.props.title = "Customer A";
  first.parts.footer.root.props.title = "Customer footer";
  first.articleTemplate.root.props.title = "Customer article";
  first.newsletter.root.props.subject = "Mine";
  assert.equal(second.pages[0].data.root.props.title, "home");
  assert.equal(second.parts.footer.root.props.title, "footer");
  assert.equal(second.articleTemplate.root.props.title, "article");
  assert.equal(master.pages[0].data.root.props.title, "home");
  assert.equal(newsletter.root.props.subject, undefined);
});

test("Website archive restores owned changes and preserves the active website on switch failures", () => {
  const memory = new Map(),
    storage = {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, value),
    };
  const template = createTemplateRegistry([registryFixture("editorial")]).get("editorial");
  const current = createWebsiteCopy(template, { root: { props: {} }, content: [] }, "owned-a"),
    next = createWebsiteCopy(template, { root: { props: {} }, content: [] }, "owned-b");
  current.pages[1].data.root.props.title = "Custom About";
  const repository = createWorkspaceRepository(storage);
  repository.load();
  repository.save(current);
  const summaries = saveWebsiteSwitch(storage, current, next, (workspace) =>
    repository.save(workspace),
  );
  assert.equal(summaries[0].id, "owned-a");
  assert.equal(createWorkspaceRepository(storage).load().workspace.instanceId, "owned-b");
  const restored = createWebsiteCopiesRepository(storage).get("owned-a");
  assert.equal(restored.pages[1].data.root.props.title, "Custom About");
  restored.pages[1].data.root.props.title = "Only in memory";
  assert.equal(
    createWebsiteCopiesRepository(storage).get("owned-a").pages[1].data.root.props.title,
    "Custom About",
  );
  assert.throws(
    () =>
      saveWebsiteSwitch(storage, next, current, () => {
        throw new Error("Conflict");
      }),
    /Conflict/,
  );
  assert.equal(createWorkspaceRepository(storage).load().workspace.instanceId, "owned-b");
  const blocked = {
    getItem: storage.getItem,
    setItem: () => {
      throw new Error("Quota");
    },
  };
  let activated = false;
  assert.throws(
    () =>
      saveWebsiteSwitch(blocked, next, current, () => {
        activated = true;
      }),
    /Quota/,
  );
  assert.equal(activated, false);
  memory.set(WEBSITE_COPIES_KEY, "broken");
  assert.throws(
    () =>
      saveWebsiteSwitch(storage, next, current, () => {
        activated = true;
      }),
    /recovery/,
  );
  assert.equal(memory.get(WEBSITE_COPIES_KEY), "broken");
  assert.equal(activated, false);
});
import { readFileSync as readSource } from "node:fs";
import postcss from "postcss";
import {
  canvasDropAxis,
  canvasHandlePosition,
  canvasInsertionIndex,
  clickedWidgetPlace,
  layerIndex,
  planElementDrop,
  planLayerDrop,
  ROOT_ZONE,
} from "./layer-drop.ts";

test("Canvas insertions respect column allowlists and reject unknown or stale destinations", () => {
  const data = dragData();
  assert.deepEqual(planElementDrop(data, dragConfig, "Text", "cols:right", 0), {
    type: "insert",
    componentType: "Text",
    destinationZone: "cols:right",
    destinationIndex: 0,
  });
  for (const [type, zone, index] of [
    ["Header", "cols:left", 0],
    ["Text", "b:missing", 0],
    ["Unknown", ROOT_ZONE, 0],
    ["Text", ROOT_ZONE, 100],
  ])
    assert.equal(planElementDrop(data, dragConfig, type, zone, index), null);
});

test("a clicked widget goes after the selected block, and never below the page footer", () => {
  const part = (part) => ({ type: "SitePart", props: { id: part, part } });
  const text = (id) => ({ type: "Text", props: { id } });
  const page = [part("header"), text("a"), text("b"), part("footer")];
  assert.deepEqual(clickedWidgetPlace(page), { zone: ROOT_ZONE, index: 3 });
  assert.deepEqual(clickedWidgetPlace(page, { zone: ROOT_ZONE, index: 1 }), { zone: ROOT_ZONE, index: 2 });
  assert.deepEqual(clickedWidgetPlace(page, { zone: ROOT_ZONE, index: 3 }), { zone: ROOT_ZONE, index: 3 });
  assert.deepEqual(clickedWidgetPlace(page, { zone: "box:content", index: 3 }), { zone: "box:content", index: 4 });
  // No footer on this page, and nothing at all on this one.
  assert.deepEqual(clickedWidgetPlace(page.slice(0, 3)), { zone: ROOT_ZONE, index: 3 });
  assert.deepEqual(clickedWidgetPlace([]), { zone: ROOT_ZONE, index: 0 });
});

test("both editors share one block menu, and one place for the canvas buttons", () => {
  const source = (path) => readSource(new URL(path, import.meta.url), "utf8");
  const post = source("../../content/newsletter-workspace.tsx");
  for (const editor of [source("./editor-shell.tsx"), post]) {
    assert.match(editor, /<BlockActions/);
    assert.doesNotMatch(editor, /[↑↓]/);
  }
  // Web and Email take the same frame, so changing the view moves nothing.
  assert.match(post, /\$\{shell\.emailShell\}/);
  assert.match(post, /footer=\{viewSwitch\}/);
  assert.doesNotMatch(post, /workspaceFooter/);
});

test("a widget name only breaks between words", () => {
  postcss.parse(readSource(new URL("./editor-shell.module.css", import.meta.url), "utf8"))
    .walkRules(/\.elementCard/, (rule) => rule.walkDecls(/^(overflow-wrap|word-break|hyphens)$/, (decl) =>
      assert.fail(`${rule.selector} { ${decl} }`)));
});

test("stacked post blocks use pointer height even when CSS reports the default flex direction", () => {
  const blocks = [
    { left: 350, right: 950, top: 320, bottom: 380 },
    { left: 350, right: 950, top: 380, bottom: 500 },
  ];
  for (const [display, direction] of [["block", "row"], ["flex", "column"], ["flow-root", "row"]]) {
    const axis = canvasDropAxis(display, direction);
    for (const x of [405, 830]) {
      assert.equal(canvasInsertionIndex(blocks, x, 323, axis), 0);
      assert.equal(canvasInsertionIndex(blocks, x, 385, axis), 1);
      assert.equal(canvasInsertionIndex(blocks, x, 495, axis), 2);
    }
  }
  assert.equal(canvasDropAxis("flex", "row"), "horizontal");
  assert.equal(canvasDropAxis("inline-flex", "row"), "horizontal");
  assert.equal(canvasDropAxis("grid", "row"), "grid");
});

test("the post drag handle stays inside the viewport at the toolbar and scroll edges", () => {
  const viewport = { left: 300, right: 1000, top: 100, bottom: 670 };
  const at = (left, top, bottom) => canvasHandlePosition({ left, top, bottom, right: 950 }, viewport, 30, 28);
  assert.deepEqual(at(357, 115, 288), { left: 324, top: 118 });
  assert.deepEqual(at(357, 287, 583), { left: 357, top: 256 });
  assert.deepEqual(at(314, 32, 148), { left: 314, top: 103 });
  assert.equal(at(357, 32, 98), null);
  assert.equal(at(357, 675, 800), null);
});

test("Canvas gaps follow vertical, horizontal and grid positions at scaled coordinates", () => {
  const rects = [
    { left: 100, right: 180, top: 100, bottom: 140 },
    { left: 200, right: 280, top: 100, bottom: 140 },
    { left: 100, right: 180, top: 170, bottom: 210 },
  ];
  assert.equal(canvasInsertionIndex([], 0, 0, "vertical"), 0);
  assert.equal(canvasInsertionIndex(rects, 120, 115, "grid"), 0);
  assert.equal(canvasInsertionIndex(rects, 190, 115, "grid"), 1);
  assert.equal(canvasInsertionIndex(rects, 290, 115, "grid"), 2);
  assert.equal(canvasInsertionIndex(rects, 110, 185, "grid"), 2);
  assert.equal(canvasInsertionIndex(rects, 290, 220, "grid"), 3);
  assert.equal(canvasInsertionIndex(rects.slice(0, 2), 190, 110, "horizontal"), 1);
  assert.equal(canvasInsertionIndex([rects[0], rects[2]], 110, 160, "vertical"), 1);
});

const dragConfig = {
  components: {
    Section: { fields: { content: { type: "slot" } } },
    Columns: {
      fields: {
        left: { type: "slot", allow: ["Text", "Section"] },
        right: { type: "slot", allow: ["Text", "Section"] },
      },
    },
    Carousel: { fields: { content: { type: "slot", allow: ["Container", "Slide"] } } },
    Container: { fields: { content: { type: "slot" } } },
    Slide: { fields: { content: { type: "slot" } } },
    Text: {},
    Header: {},
  },
};
const dragNode = (type, id, props = {}) => ({ type, props: { id, ...props } });
const dragData = () => ({
  root: {},
  content: [
    dragNode("Section", "a", {
      content: [
        dragNode("Text", "one"),
        dragNode("Text", "two"),
        dragNode("Section", "nested", { content: [] }),
      ],
    }),
    dragNode("Section", "b", { content: [] }),
    dragNode("Columns", "cols", {
      left: [dragNode("Text", "left")],
      right: [],
    }),
    dragNode("Header", "header"),
  ],
});

test("post layers only accept drops in columns present on the canvas", () => {
  for (const type of ["EmailColumns", "BodyColumns"]) {
    const fields = Object.fromEntries(["left", "right", "third", "fourth"].map((key) => [key, { type: "slot" }]));
    const config = { components: { [type]: { fields }, Text: {} } };
    const columns = dragNode(type, "cols", { left: [dragNode("Text", "text")], right: [] });
    const data = { content: [columns] };
    assert.ok(planLayerDrop(data, config, "text", "cols:right", 0));
    assert.equal(planLayerDrop(data, config, "text", "cols:third", 0), null);
    assert.equal(planElementDrop(data, config, "Text", "cols:fourth", 0), null);
    columns.props.columnLayout = { desktop: [30, 30, 40] };
    assert.ok(planElementDrop(data, config, "Text", "cols:third", 0));
  }
});

test("Layer drops distinguish insertion gaps from final reorder indexes", () => {
  const data = dragData();
  assert.deepEqual(planLayerDrop(data, dragConfig, "one", "a:content", 3), {
    type: "reorder",
    sourceIndex: 0,
    destinationIndex: 2,
    destinationZone: "a:content",
  });
  assert.deepEqual(planLayerDrop(data, dragConfig, "nested", "a:content", 0), {
    type: "reorder",
    sourceIndex: 2,
    destinationIndex: 0,
    destinationZone: "a:content",
  });
  assert.equal(planLayerDrop(data, dragConfig, "one", "a:content", 1), null);
  assert.equal(planLayerDrop(data, dragConfig, "one", "a:content", 0), null);
});

test("Layer drops support empty containers, columns, page level and moving a subtree", () => {
  const data = dragData(),
    before = structuredClone(data);
  assert.deepEqual(planLayerDrop(data, dragConfig, "nested", "b:content", 0), {
    type: "move",
    sourceIndex: 2,
    sourceZone: "a:content",
    destinationIndex: 0,
    destinationZone: "b:content",
  });
  assert.deepEqual(planLayerDrop(data, dragConfig, "left", "cols:right", 0), {
    type: "move",
    sourceIndex: 0,
    sourceZone: "cols:left",
    destinationIndex: 0,
    destinationZone: "cols:right",
  });
  assert.deepEqual(planLayerDrop(data, dragConfig, "one", ROOT_ZONE, 4), {
    type: "move",
    sourceIndex: 0,
    sourceZone: "a:content",
    destinationIndex: 4,
    destinationZone: ROOT_ZONE,
  });
  assert.deepEqual(planLayerDrop(data, dragConfig, "b", ROOT_ZONE, 4), {
    type: "reorder",
    sourceIndex: 1,
    destinationIndex: 3,
    destinationZone: ROOT_ZONE,
  });
  assert.deepEqual(data, before);
});

test("Layer drops reject cycles, unsupported nesting, stale targets and invalid gaps", () => {
  const data = dragData();
  for (const [id, zone, gap] of [
    ["a", "a:content", 0],
    ["a", "nested:content", 0],
    ["header", "cols:left", 0],
    ["one", "b:missing", 0],
    ["missing", ROOT_ZONE, 0],
    ["one", ROOT_ZONE, -1],
    ["one", ROOT_ZONE, 9],
    ["one", ROOT_ZONE, 1.5],
  ]) {
    assert.equal(
      planLayerDrop(data, dragConfig, id, zone, gap),
      null,
      `${id} -> ${zone} at ${gap}`,
    );
  }
  data.content.push(dragNode("Carousel", "carousel", { source: "articles", content: [] }));
  assert.equal(layerIndex(data, dragConfig).zones.has("carousel:content"), false);
  data.content.at(-1).props.source = "custom";
  data.content.at(-1).props.content.push(dragNode("Slide", "legacy-slide", { content: [] }));
  assert.equal(planLayerDrop(data, dragConfig, "one", "carousel:content", 0), null);
  assert.deepEqual(planElementDrop(data, dragConfig, "Container", "carousel:content", 1), {
    type: "insert", componentType: "Container", destinationZone: "carousel:content", destinationIndex: 1,
  });
  assert.deepEqual(planLayerDrop(data, dragConfig, "legacy-slide", "carousel:content", 0), null);
  assert.ok(layerIndex(data, dragConfig).zones.has("legacy-slide:content"));
});
import { upgradeAdvertiseWorkspace } from "../../puck/website/templates/cloudline/advertise-upgrade.ts";

test("Advertise upgrade adds independent standalone Sponsor once and preserves owned pages and links", () => {
  const source = workspace();
  source.pages.push({
    id: "advertise",
    name: "My custom advert page",
    path: "/partners",
    data: data(),
  });
  source.pages.push({
    id: "custom-sponsor",
    name: "Existing page",
    path: "/sponsor",
    data: data(),
  });
  source.parts.header.content.push({
    type: "Menu",
    props: {
      id: "sponsor-menu",
      style: {},
      items: [
        { label: "Advertise", href: "#footer" },
        { label: "Advertise", href: "https://custom.example.com" },
      ],
    },
  });
  const sponsor = {
    root: { props: { title: "Request a sponsorship", fullHeight: true } },
    content: [
      {
        type: "Heading",
        props: {
          id: "request-heading",
          style: {},
          text: "Request a sponsorship",
          level: "h1",
        },
      },
    ],
  };
  const before = structuredClone(source),
    original = structuredClone(sponsor);
  const result = upgradeAdvertiseWorkspace(source, data(), sponsor);
  assert.deepEqual(source, before);
  assert.deepEqual(sponsor, original);
  assert.deepEqual(result.pages[1], before.pages[1]);
  assert.deepEqual(result.pages[2], before.pages[2]);
  const page = result.pages.find((item) => item.id === "sponsor");
  assert.equal(page.path, "/sponsor-2");
  assert.equal(page.data.root.props.fullHeight, true);
  assert.equal(
    page.data.content.some((item) => item.type === "SitePart"),
    false,
  );
  assert.notEqual(page.data.content[0].props.id, sponsor.content[0].props.id);
  assert.equal(result.parts.header.content.at(-1).props.items[0].pageId, "advertise");
  assert.equal(
    result.parts.header.content.at(-1).props.items[1].href,
    "https://custom.example.com",
  );
  assert.ok(validWorkspace(result));
  assert.equal(upgradeAdvertiseWorkspace(result, data(), sponsor), result);
  const deleted = {
    ...result,
    pages: result.pages.filter((item) => item.id !== "sponsor"),
  };
  assert.equal(upgradeAdvertiseWorkspace(deleted, data(), sponsor), deleted);
});
import {
  upgradeServicesWorkspace,
  createServicesHtmlDraft,
} from "../../puck/website/templates/cloudline/services-upgrade.ts";
import { defaultProcessSteps, defaultProcess } from "../../puck/website/builder-model.ts";

test("Services upgrade creates independent native and HTML working drafts once without replacing owned pages", () => {
  const source = workspace();
  source.pages.push({
    id: "custom-services",
    name: "My services",
    path: "/services",
    data: data(),
  });
  source.parts.header.content = [
    {
      type: "Menu",
      props: {
        id: "menu",
        style: {},
        items: [
          { label: "Services", href: "#footer" },
          { label: "Services", href: "https://custom.example.com" },
        ],
      },
    },
  ];
  const services = {
    root: { props: { title: "Services" } },
    content: [
      {
        type: "Section",
        props: {
          id: "how",
          style: {},
          content: [
            {
              type: "ProcessSteps",
              props: {
                id: "process",
                style: {},
                steps: defaultProcessSteps,
                options: defaultProcess,
              },
            },
          ],
        },
      },
    ],
  };
  const before = structuredClone(source),
    template = structuredClone(services);
  const upgraded = upgradeServicesWorkspace(source, services);
  assert.deepEqual(source, before);
  assert.deepEqual(services, template);
  assert.equal(upgraded.pages.find((page) => page.id === "services").path, "/services-2");
  assert.deepEqual(upgraded.pages[1], before.pages[1]);
  const native = upgraded.pages.find((page) => page.id === "services").data;
  const testDraft = upgraded.pages.find((page) => page.id === "services-html-test").data;
  assert.equal(native.content[0].props.content[0].type, "ProcessSteps");
  assert.equal(testDraft.content[0].props.content[0].type, "CustomHtml");
  assert.notEqual(native.content[0].props.id, testDraft.content[0].props.id);
  testDraft.content[0].props.content[0].props.html = "<p>Edited HTML</p>";
  assert.equal(
    native.content[0].props.content[0].props.steps[0].title,
    defaultProcessSteps[0].title,
  );
  assert.deepEqual(services, template);
  assert.equal(upgraded.parts.header.content[0].props.items[0].pageId, "services");
  assert.equal(upgraded.parts.header.content[0].props.items[1].href, "https://custom.example.com");
  assert.ok(validWorkspace(upgraded));
  assert.equal(upgradeServicesWorkspace(upgraded, services), upgraded);
  const without = {
    ...upgraded,
    pages: upgraded.pages.filter((page) => page.id !== "services-html-test"),
  };
  assert.equal(upgradeServicesWorkspace(without, services), without);
  const copy = createServicesHtmlDraft(services);
  assert.deepEqual(services, template);
  assert.ok(validDocument(copy));
});

test("Services revision 2 retires curved settings and updates only the shipped wide card layout", () => {
  const source = workspace();
  source.servicesRevision = 1;
  const makeCardBody = (direction = "Vertical") => ({
    type: "Container",
    props: {
      id: `body-${direction}`,
      name: "Service 4 content",
      style: { direction, padding: 37, gap: 8 },
      content: [
        {
          type: "Heading",
          props: { id: `title-${direction}`, text: "My service", style: {} },
        },
        {
          type: "Text",
          props: {
            id: `copy-${direction}`,
            text: "My own description",
            style: {},
          },
        },
      ],
    },
  });
  const process = (id, variant) => ({
    type: "ProcessSteps",
    props: {
      id,
      style: {},
      options: {
        ...defaultProcess,
        variant,
        showNumbers: true,
        lineColor: "#123456",
      },
      steps: [{ title: "My step", description: "Custom copy", icon: "number" }],
    },
  });
  source.pages.push({
    id: "services",
    name: "My services",
    path: "/our-services",
    data: {
      root: { props: { title: "My own page title" } },
      content: [makeCardBody(), makeCardBody("Horizontal"), process("old-process", "wave")],
    },
  });
  source.pages[0].data.content.push(process("custom-timeline", "vertical"));
  source.pages[0].data.zones = {
    "legacy:content": [process("zoned-process", "wave")],
  };
  source.pages[0].data.content.push(makeCardBody());
  source.parts.header.content.push(process("shared-process", "wave"));
  const before = structuredClone(source);
  const result = upgradeServicesWorkspace(source, data());
  assert.deepEqual(source, before);
  assert.equal(result.servicesRevision, 2);
  assert.equal(result.pages.length, source.pages.length);
  assert.equal(
    result.pages.some((page) => page.id === "services-html-test"),
    false,
  );
  const services = result.pages.find((page) => page.id === "services");
  assert.equal(services.path, "/our-services");
  assert.equal(services.name, "My services");
  assert.deepEqual(services.data.root, before.pages.at(-1).data.root);
  const [wide, customLayout, horizontal] = services.data.content;
  assert.deepEqual(wide.props.style, {
    direction: "Grid",
    padding: 37,
    gap: 24,
    columns: 2,
    columnsTablet: 2,
    columnsMobile: 1,
  });
  assert.deepEqual(wide.props.content, before.pages.at(-1).data.content[0].props.content);
  assert.deepEqual(customLayout, before.pages.at(-1).data.content[1]);
  assert.equal(horizontal.props.options.variant, "horizontal");
  assert.equal(horizontal.props.options.lineColor, "#123456");
  assert.equal(Object.hasOwn(horizontal.props.options, "showNumbers"), false);
  assert.deepEqual(horizontal.props.steps, before.pages.at(-1).data.content[2].props.steps);
  assert.equal(result.pages[0].data.content.at(-2).props.options.variant, "vertical");
  assert.deepEqual(result.pages[0].data.content.at(-1), before.pages[0].data.content.at(-1));
  assert.equal(result.pages[0].data.zones["legacy:content"][0].props.options.variant, "horizontal");
  assert.equal(result.parts.header.content.at(-1).props.options.variant, "horizontal");
  assert.ok(validWorkspace(result));
  assert.equal(upgradeServicesWorkspace(result, data()), result);
});
import { upgradeCloudlineBranding } from "../../puck/website/templates/cloudline/branding.ts";

test("Cloudline upgrade updates shipped branding and an untouched About without resetting customer edits", () => {
  const source = workspace();
  source.pages[0].name = "Flywill Home";
  source.pages[0].data.root.props.title = "Flywill AI";
  source.parts.header.content = [
    {
      type: "Logo",
      props: {
        id: "brand",
        name: "Logo",
        src: "/templates/flywill/brand/logo.svg",
        style: { width: 114, alt: "Flywill AI" },
        href: "/",
      },
    },
  ];
  const previous = data();
  const next = data();
  next.root.props.title = "About Your Publication";
  const normalized = structuredClone(previous);
  normalized.root.props.id = "root";
  normalized.content[0].readOnly = {};
  source.pages.push({
    id: "about",
    name: "Our story",
    path: "/our-story",
    data: normalized,
  });
  source.pages.push({
    id: "custom",
    name: "My custom page",
    path: "/custom",
    data: {
      root: { props: { title: "My brand" } },
      content: [
        {
          type: "Text",
          props: {
            id: "custom-copy",
            text: "My Flywill notes stay as authored",
            style: {},
          },
        },
      ],
    },
  });
  const before = structuredClone(source);
  const upgraded = upgradeCloudlineBranding(source, { previous, next });
  assert.deepEqual(source, before);
  assert.equal(upgraded.templateId, "cloudline");
  assert.equal(upgraded.pages[0].name, "Cloudline Home");
  assert.equal(upgraded.pages[0].data.root.props.title, "Your Publication");
  assert.deepEqual(upgraded.pages[1].data, next);
  assert.equal(upgraded.pages[1].path, "/our-story");
  assert.equal(upgraded.pages[1].name, "Our story");
  assert.deepEqual(upgraded.pages[2], before.pages[2]);
  assert.equal(upgraded.parts.header.content[0].props.src, "/templates/cloudline/brand/logo.svg");
  assert.equal(upgraded.parts.header.content[0].props.style.width, 200);
  assert.equal(upgraded.parts.header.content[0].props.style.alt, "Your Publication");
  assert.equal(upgradeCloudlineBranding(upgraded, { previous, next }), upgraded);
  assert.ok(validWorkspace(upgraded));
  const repo = createWorkspaceRepository(memoryStorage());
  repo.load();
  repo.save(upgraded);
  assert.deepEqual(repo.load().workspace, upgraded);
});
test("Cloudline upgrade retains authored About pages and doesn't recreate deleted pages", () => {
  const source = workspace();
  const previous = data();
  const edited = structuredClone(previous);
  edited.content[0].props.style.padding = 37;
  source.pages.push({
    id: "about",
    name: "About",
    path: "/about",
    data: edited,
  });
  const upgraded = upgradeCloudlineBranding(source, {
    previous,
    next: { root: { props: {} }, content: [] },
  });
  assert.deepEqual(upgraded.pages[1].data, edited);
  const removed = workspace();
  assert.equal(upgradeCloudlineBranding(removed, { previous, next: data() }).pages.length, 1);
});
import {
  migrateCloudlineWorkspace,
  CLOUDLINE_LAYOUT_REVISION,
} from "../../puck/website/templates/cloudline/migrations.ts";
import {
  addPage,
  renamePage,
  deletePage,
  clonePageData,
  slugPath,
  normalizePath,
  availablePath,
  validatePage,
  createWorkspaceRepository,
  validWorkspace,
  validDocument,
  documentFor,
  pageView,
  updateDocument,
  WORKSPACE_KEY,
} from "./workspace-model.ts";

const data = () => ({
  root: { props: { title: "Home", background: "#FFFFFF" } },
  content: [
    {
      type: "Section",
      props: {
        id: "hero",
        name: "Hero",
        anchor: "top",
        style: {},
        content: [
          {
            type: "Button",
            props: { id: "button", style: { url: "#top" }, href: "#top" },
          },
          {
            type: "Posts",
            props: { id: "posts", style: {}, query: { ids: ["article-1"] } },
          },
        ],
      },
    },
    {
      type: "SitePart",
      props: { id: "footer-ref", style: {}, part: "footer" },
    },
  ],
});
const workspace = () => ({
  schemaVersion: 1,
  templateId: "flywill",
  activeView: "page:home",
  pages: [{ id: "home", name: "Home", path: "/", data: data() }],
  parts: { header: data(), footer: data() },
  newsletter: {
    root: { props: { subject: "Test" } },
    content: [{ type: "EmailText", props: { id: "email", style: {}, text: "Hello" } }],
  },
});

test("My account is available to blank, existing and template websites with a single required panel", () => {
  const sites = [workspace(), { ...workspace(), templateId: "blank" },
    createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "account-test")];
  for (const site of sites) {
    const page = documentFor(site, MY_ACCOUNT);
    assert.equal(page.root.props.title, "My account");
    assert.deepEqual(page.content.map((block) => block.type), ["SitePart", "Heading", ACCOUNT_PANEL, "SitePart"]);
    assert.equal(validDocument(page, false, true), true);
    assert.equal(validDocument(page), false);
    page.content.splice(2, 1);
    assert.equal(validDocument(page, false, true), false);
    assert.equal(documentFor(site, MY_ACCOUNT).content[2].type, ACCOUNT_PANEL);
  }
});

test("account styling and additional widgets save per site independently of header edits", async () => {
  const { planSync, applyOp } = await import("./remote-sync.ts");
  const site = workspace();
  const page = documentFor(site, MY_ACCOUNT);
  const panel = page.content[2].props;
  panel.design.buttonBackground = "#A43157FF";
  panel.labels.signOut = "Log out";
  page.content.splice(3, 0, { type: "Text", props: { id: "support", text: "Need help?", style: {} } });
  const edited = { ...updateDocument(site, MY_ACCOUNT, page), activeView: MY_ACCOUNT };
  assert.ok(validWorkspace(edited));
  const ops = planSync(site, edited);
  assert.deepEqual(ops, [{ kind: "part", part: "header", data: edited.parts.header }]);
  assert.deepEqual(planSync(applyOp(site, ops[0]), edited), []);
  const restored = JSON.parse(JSON.stringify(edited));
  const undoHeader = updateDocument(restored, "part:header", site.parts.header);
  assert.deepEqual(documentFor(undoHeader, MY_ACCOUNT), page);
  assert.equal(site.parts.header.root.props.myAccount, undefined);
});

test("the article template saves both paywall messages and shared styling without saving preview state", async () => {
  const { planSync } = await import("./remote-sync.ts");
  const original = { ...workspace(), articleTemplate: data() };
  const settings = articlePaywall();
  assert.equal(settings.signIn.action, "Subscribe");
  assert.equal(settings.paid.action, "Unlock now");
  settings.signIn.heading = "Read the rest for free";
  settings.paid.action = "Join Plus";
  settings.design.blur = 4;
  const article = {
    ...original.articleTemplate,
    root: { props: { ...original.articleTemplate.root.props, paywall: settings } },
  };
  const edited = updateDocument(original, "article-template", article);
  assert.deepEqual(planSync(original, edited), [{ kind: "part", part: "article-layout", data: article }]);
  const restored = JSON.parse(JSON.stringify(edited));
  assert.ok(validWorkspace(restored));
  const { paywall } = documentFor(restored, "article-template").root.props;
  assert.deepEqual(articlePaywall(paywall), settings);
  assert.equal(documentFor(restored, "page:home").root.props.paywall, undefined);
  assert.equal(paywall.preview, undefined);
  assert.equal(articlePaywall().design.blur, 2);
});

test("legacy article templates and partial paywall designs use defaults and preserve blank labels", () => {
  const defaults = articlePaywall();
  const settings = articlePaywall({ signIn: { dismiss: "" }, design: { fade: false } });
  assert.equal(settings.signIn.dismiss, "");
  assert.equal(settings.design.fade, false);
  assert.equal(settings.design.fadeHeight, defaults.design.fadeHeight);
  assert.deepEqual(settings.paid, defaults.paid);
});

test("the sign-in pop-up and paywall start from their one padding number and keep each side that is changed", () => {
  assert.deepEqual(modalAppearance({ padding: 20 }), { ...defaultModalAppearance, padding: 20 });
  assert.equal(paddingShorthand(modalAppearance({ padding: 20 })), "20px 20px 20px 20px");
  const modal = defaultSignInModal();
  modal.root.props.appearance = { ...defaultModalAppearance, padding: 20, paddingTop: 0, paddingLeft: 200 };
  const saved = normalizeSignInModal(JSON.parse(JSON.stringify(modal))).root.props.appearance;
  assert.equal(paddingShorthand(saved), "0px 20px 20px 80px");

  assert.equal(paywallPadding(articlePaywall().design), "24px min(24px, 8cqi) 24px min(24px, 8cqi)");
  const { design } = articlePaywall({ design: { padding: 30, paddingBottom: 6, paddingRight: 50 } });
  assert.equal(paywallPadding(design), "30px min(50px, 8cqi) 6px min(30px, 8cqi)");
});

test("the website saves modal edits with its shared settings and keeps them through header undo", async () => {
  const { planSync, applyOp, renamePageId } = await import("./remote-sync.ts");
  const original = workspace();
  const modal = defaultSignInModal();
  modal.content[0].props.text = "Welcome back";
  modal.content.push({ type: "Button", props: { id: "help", pageId: "local-page", style: { url: "/help" } } });
  const edited = saveSignInModal(original, modal);
  const ops = planSync(original, edited);
  assert.deepEqual(ops, [{ kind: "part", part: "header", data: edited.parts.header }]);
  assert.deepEqual(planSync(applyOp(original, ops[0]), edited), []);
  assert.equal(validWorkspace(edited), true);
  const restored = JSON.parse(JSON.stringify(edited));
  const undone = updateDocument(restored, "part:header", original.parts.header);
  assert.deepEqual(signInModalFromHeader(undone.parts.header), modal);
  const renamed = renamePageId(undone, "local-page", "server-page");
  assert.equal(signInModalFromHeader(renamed.parts.header).content[2].props.pageId, "server-page");
  assert.equal(signInModalFromHeader(original.parts.header).content[0].props.text, "Sign in");
});

test("an existing browser draft is imported only for its own website and never replaces a saved design", () => {
  const original = workspace();
  const localDraft = defaultSignInModal();
  localDraft.content[0].props.text = "From this browser";
  const storage = new Map([[signInModalWorkspaceKey(original, "a"), JSON.stringify(localDraft)]]);
  const browser = { getItem: (key) => storage.get(key) ?? null };
  const imported = restoreBrowserSignInModal(original, browser, "a");
  assert.deepEqual(signInModalFromHeader(imported.parts.header), localDraft);
  assert.equal(restoreBrowserSignInModal(original, browser, "b"), original);
  const saved = saveSignInModal(original, defaultSignInModal());
  assert.equal(restoreBrowserSignInModal(saved, browser, "a"), saved);
  assert.equal(restoreBrowserSignInModal(original, { getItem: () => "invalid" }, "a"), original);
});

test("article templates are independently saved without changing legacy pages or email documents", () => {
  const original = workspace();
  assert.equal(validWorkspace(original), true);
  const articleLayout = {
    root: { props: { title: "Article" } },
    content: [{ type: "ArticleBody", props: { id: "article-body", style: {} } }],
  };
  const updated = updateDocument(original, "article-template", articleLayout);
  updated.activeView = "article-template";
  assert.equal(validWorkspace(updated), true);
  assert.equal(documentFor(updated, "article-template"), articleLayout);
  assert.equal(updated.pages, original.pages);
  assert.equal(updated.newsletter, original.newsletter);
  assert.equal(original.articleTemplate, undefined);
  updated.newsletter = {
    ...original.newsletter,
    content: [
      ...original.newsletter.content,
      {
        type: "EmailArticleBody",
        props: {
          id: "email-shared-body",
          style: {},
          showTitle: true,
          showMeta: true,
        },
      },
    ],
  };
  assert.equal(validWorkspace(updated), true);
});
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    values,
  };
}

function cloudlineDraft() {
  const draft = workspace();
  const cta = {
    type: "Section",
    props: {
      id: "flywill-cta",
      name: "Subscription CTA",
      anchor: "subscribe",
      style: { background: "#DDF0FF", gradientTo: "#53A8ED", paddingTop: 85 },
      content: [
        {
          type: "Text",
          props: {
            id: "cta-heading",
            style: {},
            text: "My edited subscription message",
          },
        },
      ],
    },
  };
  draft.pages[0].data = {
    root: { props: { title: "My publication", background: "#53A8ED" } },
    content: [
      {
        type: "SitePart",
        props: { id: "shared-header", style: {}, part: "header" },
      },
      {
        type: "Section",
        props: {
          id: "flywill-hero",
          style: {
            background: "#038CEE",
            gradientTo: "#B9DCF6",
            paddingTop: 123,
          },
          content: [
            {
              type: "Text",
              props: { id: "intro", style: {}, text: "Keep my hero text" },
            },
          ],
        },
      },
      cta,
      {
        type: "SitePart",
        props: { id: "shared-footer", style: {}, part: "footer" },
      },
    ],
  };
  draft.parts.header = {
    root: { props: { partOnly: true } },
    content: [
      {
        type: "Container",
        props: {
          id: "flywill-header",
          style: {
            background: "#E7F5FF",
            backgroundOpacity: 88,
            position: "sticky",
          },
          content: [
            {
              type: "Menu",
              props: {
                id: "my-menu",
                style: {},
                items: [{ label: "My About", href: "/about" }],
              },
            },
          ],
        },
      },
    ],
  };
  draft.parts.footer = {
    root: { props: { partOnly: true } },
    content: [
      {
        type: "Section",
        props: {
          id: "footer-wrap",
          anchor: "footer",
          style: { background: "#53A8ED", paddingTop: 36, paddingBottom: 30 },
          content: [
            {
              type: "Container",
              props: {
                id: "flywill-footer",
                name: "My footer card",
                style: {},
                content: [
                  {
                    type: "Text",
                    props: {
                      id: "copyright",
                      style: {},
                      text: "Keep my footer details",
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    ],
  };
  return draft;
}
const defaultFooter = () => ({
  root: { props: { partOnly: true } },
  content: [
    {
      type: "Section",
      props: {
        id: "footer-wrap",
        style: {},
        content: [
          {
            type: "Section",
            props: {
              id: "flywill-cta",
              name: "Subscription CTA",
              anchor: "subscribe",
              style: {},
              content: [
                {
                  type: "Text",
                  props: {
                    id: "cta-heading",
                    style: {},
                    text: "Default subscription message",
                  },
                },
              ],
            },
          },
        ],
      },
    },
  ],
});

test("Cloudline upgrade applies requested Home/header colours and moves edited CTA into one shared footer", () => {
  const original = cloudlineDraft();
  const before = structuredClone(original);
  const updated = migrateCloudlineWorkspace(original, defaultFooter());
  assert.equal(updated.templateRevision, CLOUDLINE_LAYOUT_REVISION);
  const hero = updated.pages[0].data.content[1];
  assert.equal(hero.props.style.background, "#0082EA");
  assert.equal(hero.props.style.gradientTo, "#FFFFFF");
  assert.equal(hero.props.style.gradientAngle, 180);
  assert.equal(hero.props.style.paddingTop, 123);
  assert.equal(hero.props.content[0].props.text, "Keep my hero text");
  assert.equal(updated.pages[0].data.root.props.background, "#FFFFFF");
  assert.equal(updated.parts.header.content[0].props.style.background, "#FFFFFF");
  assert.equal(updated.parts.header.content[0].props.style.backgroundOpacity, 80);
  assert.equal(updated.parts.header.content[0].props.style.position, "sticky");
  assert.deepEqual(
    updated.parts.header.content[0].props.content,
    original.parts.header.content[0].props.content,
  );
  assert.equal(
    updated.pages[0].data.content.some((block) => block.props.id === "flywill-cta"),
    false,
  );
  const wrap = updated.parts.footer.content[0];
  assert.equal(wrap.props.content.length, 2);
  assert.equal(wrap.props.content[0].props.content[0].props.text, "My edited subscription message");
  assert.equal(wrap.props.content[0].props.style.background, "transparent");
  assert.equal(wrap.props.content[1].props.content[0].props.text, "Keep my footer details");
  assert.deepEqual(updated.newsletter, original.newsletter);
  assert.equal(validWorkspace(updated), true);
  assert.deepEqual(original, before);
});

test("Cloudline migration keeps custom page sections and does not reset edits on subsequent loads", () => {
  const draft = cloudlineDraft();
  const copy = clonePageData(draft.pages[0].data, "copy");
  draft.pages.push({
    id: "copy",
    name: "Home copy",
    path: "/copy",
    data: copy,
  });
  const custom = clonePageData(draft.pages[0].data, "custom");
  custom.content[2].props.content[0].props.text = "A different page-specific CTA";
  draft.pages.push({
    id: "custom",
    name: "Custom",
    path: "/custom",
    data: custom,
  });
  const updated = migrateCloudlineWorkspace(draft, defaultFooter());
  assert.equal(updated.pages[1].data.content.length, 3);
  assert.equal(updated.pages[2].data.content.length, 4);
  updated.pages[0].data.content[1].props.style.background = "#ABCDEF";
  assert.equal(migrateCloudlineWorkspace(updated, defaultFooter()), updated);
  assert.equal(
    migrateCloudlineWorkspace(updated, defaultFooter()).pages[0].data.content[1].props.style
      .background,
    "#ABCDEF",
  );
  const future = {
    ...updated,
    templateRevision: CLOUDLINE_LAYOUT_REVISION + 1,
  };
  assert.equal(migrateCloudlineWorkspace(future, defaultFooter()), future);
});

test("a saved Cloudline migration retains the previous draft as backup and reloads without duplicate CTAs", () => {
  const draft = cloudlineDraft();
  const storage = memoryStorage();
  storage.setItem(WORKSPACE_KEY, JSON.stringify(draft));
  const repository = createWorkspaceRepository(storage);
  const loaded = repository.load().workspace;
  repository.save(migrateCloudlineWorkspace(loaded, defaultFooter()));
  assert.deepEqual(JSON.parse(storage.getItem(`${WORKSPACE_KEY}:backup`)), draft);
  const restored = createWorkspaceRepository(storage).load().workspace;
  assert.equal(migrateCloudlineWorkspace(restored, defaultFooter()), restored);
  assert.equal(
    restored.parts.footer.content[0].props.content.filter(
      (block) => block.props.id === "flywill-cta",
    ).length,
    1,
  );
});

test("the overlap revision upgrades saved Home spacing without reapplying earlier colours or footer changes", () => {
  const draft = migrateCloudlineWorkspace(cloudlineDraft(), defaultFooter());
  draft.templateRevision = 1;
  const hero = draft.pages[0].data.content[1];
  hero.props.style = {
    ...hero.props.style,
    background: "#ABCDEF",
    paddingBottom: 140,
  };
  hero.props.content.push(
    {
      type: "Image",
      props: {
        id: "hero-cloud-left",
        style: { width: 345, bottom: "12%" },
        src: "/cloud.png",
      },
    },
    {
      type: "Image",
      props: {
        id: "hero-paper-plane",
        style: { width: 315, bottom: "-3%" },
        src: "/plane.png",
      },
    },
  );
  draft.pages[0].data.content.splice(2, 0, {
    type: "Section",
    props: {
      id: "flywill-white-panel",
      style: { background: "#FFFFFF", radius: 22, paddingTop: 90 },
      content: [
        {
          type: "Text",
          props: {
            id: "article-intro",
            style: {},
            text: "Keep the article section",
          },
        },
      ],
    },
  });
  draft.parts.header.content[0].props.style.background = "#FEDCBA";
  const before = structuredClone(draft);
  const updated = migrateCloudlineWorkspace(draft, defaultFooter());
  const updatedHero = updated.pages[0].data.content[1];
  const panel = updated.pages[0].data.content[2];
  assert.equal(updatedHero.props.style.background, "#ABCDEF");
  assert.equal(updatedHero.props.style.paddingBottom, 220);
  assert.equal(updatedHero.props.style.paddingBottomMobile, 128);
  assert.equal(updatedHero.props.content[1].props.style.bottom, "35%");
  assert.equal(updatedHero.props.content[2].props.style.bottom, "12%");
  assert.equal(panel.props.style.marginTop, -192);
  assert.equal(panel.props.style.marginTopMobile, -72);
  assert.equal(panel.props.style.outerGutter, true);
  assert.equal(panel.props.style.radius, 22);
  assert.deepEqual(panel.props.content, before.pages[0].data.content[2].props.content);
  assert.deepEqual(updated.parts, before.parts);
  assert.deepEqual(updated.newsletter, before.newsletter);
  assert.deepEqual(draft, before);
  assert.equal(validWorkspace(updated), true);
  panel.props.style.marginTop = -64;
  assert.equal(migrateCloudlineWorkspace(updated, defaultFooter()), updated);
  assert.equal(panel.props.style.marginTop, -64);
});

test("footer overlap upgrades only Home placement and preserves the shared footer and later edits", () => {
  const draft = migrateCloudlineWorkspace(cloudlineDraft(), defaultFooter());
  draft.templateRevision = 2;
  draft.pages[0].data.content.splice(2, 0, {
    type: "Section",
    props: {
      id: "flywill-white-panel",
      style: { radius: 22, zIndex: 2 },
      content: [],
    },
  });
  draft.pages.push({
    id: "about",
    name: "About",
    path: "/about",
    data: data(),
  });
  const before = structuredClone(draft);
  const updated = migrateCloudlineWorkspace(draft, defaultFooter());
  const footer = updated.pages[0].data.content[3];
  assert.equal(footer.props.style.marginTop, -192);
  assert.equal(footer.props.style.marginTopMobile, -72);
  assert.equal(footer.props.style.position, "relative");
  assert.ok(footer.props.style.zIndex < updated.pages[0].data.content[2].props.style.zIndex);
  assert.equal(updated.pages[0].data.content[2].props.style.radius, 22);
  assert.deepEqual(updated.pages[0].data.content[1], before.pages[0].data.content[1]);
  assert.deepEqual(updated.parts, before.parts);
  assert.deepEqual(updated.newsletter, before.newsletter);
  assert.deepEqual(updated.pages[1], before.pages[1]);
  assert.deepEqual(draft, before);
  assert.equal(validWorkspace(updated), true);
  footer.props.style.marginTop = -80;
  assert.equal(migrateCloudlineWorkspace(updated, defaultFooter()), updated);
  assert.equal(footer.props.style.marginTop, -80);
  const separated = structuredClone(before);
  separated.pages[0].data.content.splice(3, 0, {
    type: "Section",
    props: { id: "custom-section", style: {}, content: [] },
  });
  const unchanged = migrateCloudlineWorkspace(separated, defaultFooter());
  assert.deepEqual(
    unchanged.pages[0].data.content[4].props.style,
    before.pages[0].data.content[3].props.style,
  );
});

test("the footer gradient update preserves content and overlap, and runs only once", () => {
  const draft = migrateCloudlineWorkspace(cloudlineDraft(), defaultFooter());
  draft.templateRevision = 3;
  draft.pages[0].data.content.splice(2, 0, {
    type: "Section",
    props: {
      id: "flywill-white-panel",
      style: { marginTop: -192, marginTopMobile: -72, radius: 22, zIndex: 2 },
      content: [],
    },
  });
  draft.pages[0].data.content[3].props.style = {
    marginTop: -192,
    marginTopMobile: -72,
    zIndex: 1,
  };
  const oldFooter = draft.parts.footer.content[0];
  oldFooter.props.style = {
    ...oldFooter.props.style,
    background: "#DDF0FF",
    gradientTo: "#53A8ED",
    gradientAngle: 90,
    backgroundOpacity: 62,
  };
  const before = structuredClone(draft);
  const updated = migrateCloudlineWorkspace(draft, defaultFooter());
  const footer = updated.parts.footer.content[0];
  assert.deepEqual(footer.props.style, {
    ...before.parts.footer.content[0].props.style,
    background: "#FFFFFF",
    gradientTo: "#45A4F0",
    backgroundType: "gradient",
    gradientAngle: 180,
    backgroundOpacity: 100,
  });
  assert.deepEqual(footer.props.content, before.parts.footer.content[0].props.content);
  assert.deepEqual(updated.pages, before.pages);
  assert.deepEqual(updated.parts.header, before.parts.header);
  assert.deepEqual(updated.newsletter, before.newsletter);
  assert.deepEqual(draft, before);
  assert.equal(validWorkspace(updated), true);
  footer.props.style.background = "#ABCDEF";
  assert.equal(migrateCloudlineWorkspace(updated, defaultFooter()), updated);
  assert.equal(footer.props.style.background, "#ABCDEF");
});

test("page names and URLs are normalized, unique and reserved safely", () => {
  const pages = workspace().pages;
  assert.equal(slugPath("Àbout Our Team!"), "/about-our-team");
  assert.equal(normalizePath(" About/Team/ "), "/about/team");
  assert.match(validatePage(pages, "Home 2", "/"), /already/);
  for (const path of [
    "/editor",
    "/api/test",
    "https://example.com",
    "/../abc",
    "/about?x=1",
    "/about#top",
    "/a//b",
  ])
    assert.ok(validatePage(pages, "Page", path), path);
  assert.equal(validatePage(pages, "About", "/about"), null);
  assert.ok(validatePage(pages, "", "/about"));
  assert.match(validatePage(pages, "New home", "/new-home", "home"), /must stay/);
  assert.equal(availablePath(pages, "/"), "/home-copy");
  assert.equal(availablePath(pages, "/api/test"), "/api-page/test");
});
test("creating and renaming pages preserve independent content and selected view", () => {
  const original = workspace();
  let result = addPage(original, {
    id: "about",
    name: " About ",
    path: "ABOUT/",
    data: clonePageData(data(), "about"),
  });
  assert.equal(result.activeView, "page:about");
  assert.equal(result.pages[1].path, "/about");
  result = renamePage(result, "about", "Team", "/team");
  assert.equal(result.pages[1].name, "Team");
  assert.equal(result.pages[1].path, "/team");
  assert.equal(original.pages.length, 1);
  assert.notEqual(result.pages[1].data, original.pages[0].data);
  assert.throws(
    () =>
      addPage(result, {
        id: "other",
        name: "Team",
        path: "/team",
        data: data(),
      }),
    /already/,
  );
});
test("duplicating a page clones nested IDs and anchors, preserves article IDs and shared parts", () => {
  const original = data();
  const copy = clonePageData(original, "copy");
  assert.equal(copy.content[0].props.id, "copy-1");
  assert.equal(copy.content[0].props.content[0].props.id, "copy-2");
  assert.equal(copy.content[0].props.content[0].props.href, "#top-copy");
  assert.equal(copy.content[0].props.content[0].props.style.url, "#top-copy");
  assert.deepEqual(copy.content[0].props.content[1].props.query.ids, ["article-1"]);
  assert.equal(copy.content[1].props.part, "footer");
  copy.root.props.background = "#000000";
  assert.equal(original.root.props.background, "#FFFFFF");
});

test("page copies remap legacy Puck zone owners and validation rejects malformed documents", () => {
  const original = data();
  original.zones = {
    "hero:legacy": [
      {
        type: "Text",
        props: { id: "legacy-text", style: {}, text: "Legacy slot" },
      },
    ],
  };
  const copy = clonePageData(original, "copy");
  assert.ok(copy.zones["copy-1:legacy"]);
  assert.equal(copy.zones["copy-1:legacy"][0].props.id, "copy-5");
  const broken = workspace();
  broken.pages[0].data.content[0].props.content.push({
    type: "Menu",
    props: { id: "bad-menu", style: {} },
  });
  assert.equal(validWorkspace(broken), false);
  const duplicate = workspace();
  duplicate.pages[0].data.content.push(structuredClone(duplicate.pages[0].data.content[0]));
  assert.equal(validWorkspace(duplicate), false);
});
test("deleting a page protects home and selects home if deleting active page", () => {
  const result = addPage(workspace(), {
    id: "about",
    name: "About",
    path: "/about",
    data: data(),
  });
  assert.throws(() => deletePage(result, "home"), /cannot/);
  const removed = deletePage(result, "about");
  assert.equal(removed.activeView, "page:home");
  assert.equal(removed.pages.length, 1);
  assert.equal(result.pages.length, 2);
});
test("documents stay separate across page, newsletter and global part switches", () => {
  const initial = workspace();
  const changed = { ...data(), root: { props: { title: "Edited header" } } };
  const result = updateDocument(initial, "part:header", changed);
  assert.equal(documentFor(result, "part:header").root.props.title, "Edited header");
  assert.equal(documentFor(result, "page:home").root.props.title, "Home");
  assert.equal(documentFor(result, "newsletter").root.props.subject, "Test");
});
test("repository roundtrip preserves pages, styles, shared parts, newsletter and active view", () => {
  const storage = memoryStorage();
  const repository = createWorkspaceRepository(storage);
  assert.equal(repository.load().state, "empty");
  const first = workspace();
  assert.equal(validWorkspace(first), true);
  repository.save(first);
  const second = addPage(first, {
    id: "about",
    name: "About",
    path: "/about",
    data: data(),
  });
  second.pages[1].data.root.props.background = "#00FF00";
  repository.save(second);
  assert.deepEqual(createWorkspaceRepository(storage).load().workspace, second);
  assert.deepEqual(JSON.parse(storage.getItem(`${WORKSPACE_KEY}:backup`)), first);
});
test("invalid or future-version data is preserved and requires explicit recovery", () => {
  for (const raw of [
    "broken json",
    JSON.stringify({ ...workspace(), schemaVersion: 2 }),
    JSON.stringify({ ...workspace(), activeView: "page:missing" }),
  ]) {
    const storage = memoryStorage();
    storage.setItem(WORKSPACE_KEY, raw);
    const repository = createWorkspaceRepository(storage);
    assert.equal(repository.load().state, "invalid");
    assert.throws(() => repository.save(workspace()), /recovery/);
    assert.equal(storage.getItem(WORKSPACE_KEY), raw);
    repository.save(workspace(), true);
    assert.equal(storage.getItem(`${WORKSPACE_KEY}:recovery`), raw);
  }
});
test("a valid backup is recovered without overwriting the unreadable primary", () => {
  const storage = memoryStorage();
  storage.setItem(WORKSPACE_KEY, "broken");
  storage.setItem(`${WORKSPACE_KEY}:backup`, JSON.stringify(workspace()));
  const repository = createWorkspaceRepository(storage);
  assert.equal(repository.load().state, "recovered");
  assert.equal(storage.getItem(WORKSPACE_KEY), "broken");
  repository.save(workspace(), true);
  assert.equal(storage.getItem(`${WORKSPACE_KEY}:recovery`), "broken");
});
test("failed writes keep the last saved draft, and another tab cannot silently overwrite it", () => {
  const storage = memoryStorage();
  const repository = createWorkspaceRepository(storage);
  repository.load();
  repository.save(workspace());
  const before = storage.getItem(WORKSPACE_KEY);
  const failing = createWorkspaceRepository({
    getItem: storage.getItem,
    setItem() {
      throw new Error("QuotaExceededError");
    },
  });
  failing.load();
  assert.throws(() => failing.save(workspace()), /Quota/);
  assert.equal(storage.getItem(WORKSPACE_KEY), before);
  storage.setItem(WORKSPACE_KEY, JSON.stringify({ ...workspace(), activeView: "newsletter" }));
  assert.throws(() => repository.save(workspace()), /different tab/);
});

test("archive layout revision replaces only an untouched starter and preserves other documents", () => {
  const draft = workspace();
  draft.templateRevision = 4;
  const previous = data();
  const replacement = data();
  replacement.root.props.title = "Latest AI news and insights";
  replacement.content[0].props.name = "Archive hero";
  draft.pages.push({
    id: "newsletter",
    name: "My archive",
    path: "/stories",
    data: previous,
  });
  const before = structuredClone(draft);
  const storage = memoryStorage();
  const repository = createWorkspaceRepository(storage);
  repository.load();
  repository.save(draft);
  const updated = migrateCloudlineWorkspace(draft, defaultFooter(), {
    previous,
    next: replacement,
  });
  assert.deepEqual(updated.pages[1], {
    id: "newsletter",
    name: "My archive",
    path: "/stories",
    data: replacement,
  });
  assert.deepEqual(updated.pages[0], before.pages[0]);
  assert.deepEqual(updated.parts, before.parts);
  assert.deepEqual(updated.newsletter, before.newsletter);
  assert.equal(updated.activeView, before.activeView);
  assert.deepEqual(draft, before);
  assert.equal(validWorkspace(updated), true);
  repository.save(updated);
  assert.deepEqual(JSON.parse(storage.getItem(`${WORKSPACE_KEY}:backup`)), before);
  const loaded = repository.load().workspace;
  loaded.pages[1].data.content[0].props.name = "My later edit";
  assert.equal(
    migrateCloudlineWorkspace(loaded, defaultFooter(), {
      previous,
      next: replacement,
    }),
    loaded,
  );
  assert.equal(loaded.pages[1].data.content[0].props.name, "My later edit");
});

test("archive update preserves authored pages and does not recreate a removed archive", () => {
  const previous = data();
  const replacement = data();
  replacement.root.props.title = "New archive";
  const draft = workspace();
  draft.templateRevision = 4;
  const edited = structuredClone(previous);
  edited.content[0].props.style.background = "#ABCDEF";
  draft.pages.push({
    id: "newsletter",
    name: "Newsletter",
    path: "/newsletter",
    data: edited,
  });
  const updated = migrateCloudlineWorkspace(draft, defaultFooter(), {
    previous,
    next: replacement,
  });
  assert.deepEqual(updated.pages[1].data, edited);
  const removed = workspace();
  removed.templateRevision = 4;
  assert.equal(
    migrateCloudlineWorkspace(removed, defaultFooter(), {
      previous,
      next: replacement,
    }).pages.length,
    1,
  );
});

test("an opened legacy archive retries after revision 5 despite Puck's injected defaults", () => {
  const previous = data();
  const opened = structuredClone(previous);
  opened.root.props.partOnly = false;
  opened.root.props.id = "root";
  opened.root.readOnly = {};
  opened.zones = { "legacy-empty:content": [] };
  opened.content[0].readOnly = {};
  opened.content[0].props.content[0].readOnly = {};
  const replacement = data();
  replacement.root.props.title = "Latest AI news and insights";
  const draft = workspace();
  draft.templateRevision = 5;
  draft.pages.push({
    id: "newsletter",
    name: "Newsletter archive",
    path: "/newsletter",
    data: opened,
  });
  const before = structuredClone(draft);
  const updated = migrateCloudlineWorkspace(draft, defaultFooter(), {
    previous,
    next: replacement,
  });
  assert.deepEqual(updated.pages[1].data, replacement);
  assert.deepEqual(updated.pages[0], before.pages[0]);
  assert.deepEqual(updated.parts, before.parts);
  assert.deepEqual(updated.newsletter, before.newsletter);
  assert.deepEqual(draft, before);
  assert.equal(validWorkspace(updated), true);
  assert.equal(
    migrateCloudlineWorkspace(updated, defaultFooter(), {
      previous,
      next: replacement,
    }),
    updated,
  );
});

test("archive normalization retains authored root settings, content, permissions and nonempty zones", () => {
  const previous = data();
  const replacement = data();
  replacement.root.props.title = "New archive";
  const edits = [
    (page) => {
      page.root.props.background = "#112233";
    },
    (page) => {
      page.root.props.partOnly = true;
    },
    (page) => {
      page.content[0].readOnly = { name: true };
    },
    (page) => {
      page.content[0].props.content[0].props.name = "My content";
    },
    (page) => {
      page.zones = {
        "legacy:content": [
          {
            type: "Text",
            props: { id: "extra", text: "Keep this", style: {} },
          },
        ],
      };
    },
  ];
  for (const edit of edits) {
    const draft = workspace();
    draft.templateRevision = 5;
    const authored = structuredClone(previous);
    edit(authored);
    draft.pages.push({
      id: "newsletter",
      name: "Newsletter",
      path: "/newsletter",
      data: authored,
    });
    assert.deepEqual(
      migrateCloudlineWorkspace(draft, defaultFooter(), {
        previous,
        next: replacement,
      }).pages[1].data,
      authored,
    );
  }
});

test("Starter layouts and widget defaults target owned pages after URL changes", () => {
  const template = createTemplateRegistry([registryFixture()]).get("cloudline");
  const workspace = createWebsiteCopy(template, { root: { props: {} }, content: [] }, "copy-links");
  workspace.pages[1].path = "/our-story";
  const targets = templatePageTargets(template, workspace.pages);
  const source = { items: [{ label: "About", pageId: "about", href: "" }] };
  const result = rebindTemplatePageLinks(source, targets);
  assert.equal(result.items[0].pageId, workspace.pages[1].id);
  assert.equal(source.items[0].pageId, "about");
  assert.deepEqual(templatePageTargets(undefined, workspace.pages), {});
  const legacy = {
    ...workspace,
    pages: workspace.pages.map((page, index) => ({
      ...page,
      id: template.pages[index].id,
      templatePageId: undefined,
    })),
  };
  assert.equal(templatePageTargets(template, legacy.pages).about, "about");
});

test("Legacy upgrades are scoped to their source design and never reapply to versioned owned copies", () => {
  const definition = registryFixture();
  let calls = 0;
  definition.upgrade = (workspace) => {
    calls++;
    return { ...workspace, brandingRevision: 1 };
  };
  const master = createTemplateRegistry([definition]).get("cloudline");
  const owned = createWebsiteCopy(master, { root: { props: {} }, content: [] }, "pinned-copy");
  assert.equal(upgradeTemplateWorkspace(master, owned), owned);
  const legacy = {
    ...owned,
    templateId: "flywill",
    templateVersion: undefined,
  };
  assert.equal(upgradeTemplateWorkspace(master, legacy).brandingRevision, 1);
  assert.equal(calls, 1);
  const unrelated = { ...legacy, templateId: "editorial" };
  assert.equal(upgradeTemplateWorkspace(master, unrelated), unrelated);
  assert.equal(upgradeTemplateWorkspace(undefined, unrelated), unrelated);
  assert.equal(calls, 1);
});

import {
  changeResponsiveStyle,
  resetResponsiveStyle,
  resolveResponsiveStyle,
  RESPONSIVE_GROUPS,
} from "../../puck/shared/responsive-style.ts";
test("responsive drafts and resets roundtrip through existing storage and detach on page duplication", () => {
  const source = workspace();
  const storage = memoryStorage();
  const repository = createWorkspaceRepository(storage);
  repository.load();
  const document = structuredClone(source.pages[0].data);
  const base = {
    padding: 24,
    paddingTopMobile: 0,
    fontSize: 40,
    hideMobile: true,
  };
  document.content[0].props.style = {
    ...base,
    ...changeResponsiveStyle(base, "tablet", { fontSize: 28, paddingTop: 12 }),
  };
  const updated = updateDocument(source, "page:home", document);
  repository.save(updated);
  const loaded = createWorkspaceRepository(storage).load().workspace;
  assert.equal(
    resolveResponsiveStyle(loaded.pages[0].data.content[0].props.style, "mobile").fontSize,
    28,
  );
  assert.equal(
    resolveResponsiveStyle(loaded.pages[0].data.content[0].props.style, "mobile").paddingTop,
    0,
  );
  assert.deepEqual(source.pages[0].data.content[0].props.style, {});
  const copy = clonePageData(loaded.pages[0].data, "responsive-copy");
  copy.content[0].props.style.responsive.tablet.fontSize = 22;
  assert.equal(loaded.pages[0].data.content[0].props.style.responsive.tablet.fontSize, 28);
  const resetStyle = {
    ...document.content[0].props.style,
    ...resetResponsiveStyle(document.content[0].props.style, "mobile", RESPONSIVE_GROUPS.Padding),
  };
  const resetData = structuredClone(document);
  resetData.content[0].props.style = resetStyle;
  repository.save(updateDocument(updated, "page:home", resetData));
  const resetLoaded =
    createWorkspaceRepository(storage).load().workspace.pages[0].data.content[0].props.style;
  assert.equal(resolveResponsiveStyle(resetLoaded, "mobile").paddingTop, 12);
  assert.equal(resetLoaded.hideMobile, true);
  assert.equal(resetLoaded.paddingTopMobile, undefined);
});

test("widget style versions and appearance survive storage, copy and undo snapshots without migrating old styles", () => {
  const original = workspace();
  const storage = memoryStorage();
  const repository = createWorkspaceRepository(storage);
  repository.load();
  const document = structuredClone(original.pages[0].data);
  document.content[0].props.style = {
    styleVersion: 2,
    gap: 37,
    responsive: { mobile: { gap: 29, direction: "Vertical" } },
  };
  document.content[0].props.content.push({
    type: "Menu",
    props: {
      id: "neutral-menu",
      name: "Navigation",
      style: { styleVersion: 2, fontSize: 18 },
      theme: { gap: 36, popupBackground: "#FFFFFF" },
      items: [],
      layout: "horizontal",
    },
  });
  const changed = updateDocument(original, "page:home", document);
  repository.save(changed);
  const saved = createWorkspaceRepository(storage).load().workspace;
  assert.deepEqual(saved.pages[0].data, document);
  assert.deepEqual(saved.parts, original.parts);
  assert.deepEqual(original.pages[0].data.content[0].props.style, {});
  const copy = clonePageData(saved.pages[0].data, "neutral-copy");
  copy.content[0].props.content.at(-1).props.theme.gap = 12;
  assert.equal(saved.pages[0].data.content[0].props.content.at(-1).props.theme.gap, 36);
  const undone = updateDocument(saved, "page:home", original.pages[0].data);
  assert.deepEqual(undone.pages[0].data, original.pages[0].data);
  assert.deepEqual(updateDocument(undone, "page:home", document).pages[0].data, document);
});

test("optional Button icons/hover and signup visibility roundtrip, detach on copy and restore with document history snapshots", () => {
  const original = workspace();
  const before = structuredClone(original);
  const storage = memoryStorage();
  const repository = createWorkspaceRepository(storage);
  repository.load();
  const document = structuredClone(original.pages[0].data);
  document.content[0].props.content.push(
    {
      type: "Button",
      props: {
        id: "styled-button",
        name: "Join us",
        style: { styleVersion: 2, label: "Join us", background: "#FFFFFF", color: "#913B35" },
        icon: "arrow-up-right",
        iconStyle: { position: "after", size: 24, gap: 0, colorMode: "custom", color: "#913B35" },
        hover: { enabled: true, background: "#913B35", color: "#FFFFFF", duration: 0 },
      },
    },
    {
      type: "SubscribeForm",
      props: {
        id: "plain-signup",
        name: "Signup",
        style: {},
        placeholder: "Your email",
        label: "Subscribe",
        compact: true,
        showIcon: false,
        hover: { enabled: true, color: "#913B35" },
      },
    },
    {
      type: "Button",
      props: { id: "old-button", name: "Old button", style: { label: "Read more →" } },
    },
    {
      type: "SubscribeForm",
      props: {
        id: "old-signup",
        name: "Old signup",
        style: {},
        placeholder: "Email",
        label: "Subscribe",
        compact: true,
      },
    },
  );
  const updated = updateDocument(original, "page:home", document);
  repository.save(updated);
  const loaded = createWorkspaceRepository(storage).load().workspace;
  assert.deepEqual(loaded.pages[0].data, document);
  const children = loaded.pages[0].data.content[0].props.content;
  assert.equal(children.at(-2).props.icon, undefined);
  assert.equal(children.at(-2).props.style.label, "Read more →");
  assert.equal(children.at(-1).props.showIcon, undefined);
  const copy = clonePageData(loaded.pages[0].data, "button-copy");
  const copied = copy.content[0].props.content;
  copied.at(-4).props.iconStyle.color = "#000000";
  copied.at(-4).props.hover.background = "#000000";
  copied.at(-3).props.showIcon = true;
  assert.equal(children.at(-4).props.iconStyle.color, "#913B35");
  assert.equal(children.at(-4).props.hover.background, "#913B35");
  assert.equal(children.at(-3).props.showIcon, false);
  const undone = updateDocument(loaded, "page:home", original.pages[0].data);
  assert.deepEqual(undone.pages[0].data, original.pages[0].data);
  assert.deepEqual(updateDocument(undone, "page:home", document).pages[0].data, document);
  assert.deepEqual(original, before);
  assert.deepEqual(loaded.parts, original.parts);
});

test("page header/footer switches preserve legacy references, placement and device-specific styles", () => {
  const original = data();
  original.content.unshift({
    type: "SitePart",
    props: {
      id: "header-ref",
      name: "My header placement",
      part: "header",
      style: { marginTop: 17, hideTablet: true, widthMode: "Fill" },
    },
  });
  original.content.at(-1).props.style = { marginTop: -192, marginTopMobile: -72 };
  const before = structuredClone(original);
  assert.equal(pageShowsSitePart(original, "header"), true);
  assert.equal(pageShowsSitePart(original, "footer"), true);
  assert.deepEqual(pageSitePartAttributes(original.root.props), {
    "data-page-header-hidden": undefined,
    "data-page-footer-hidden": undefined,
  });
  const hiddenHeader = setPageSitePartVisibility(original, "header", false);
  const hiddenBoth = setPageSitePartVisibility(hiddenHeader, "footer", false);
  assert.equal(pageShowsSitePart(hiddenHeader, "header"), false);
  assert.equal(pageShowsSitePart(hiddenHeader, "footer"), true);
  assert.equal(pageShowsSitePart(hiddenBoth, "footer"), false);
  assert.equal(hiddenBoth.content, original.content);
  assert.deepEqual(pageSitePartAttributes(hiddenBoth.root.props), {
    "data-page-header-hidden": true,
    "data-page-footer-hidden": true,
  });
  const restored = setPageSitePartVisibility(
    setPageSitePartVisibility(hiddenBoth, "header", true),
    "footer",
    true,
  );
  assert.equal(pageShowsSitePart(restored, "header"), true);
  assert.equal(pageShowsSitePart(restored, "footer"), true);
  assert.deepEqual(restored.content, before.content);
  assert.deepEqual(original, before);
});

test("standalone pages add missing linked parts once, with unique IDs and unchanged body/metadata", () => {
  const original = data();
  original.content.pop();
  original.root.props.fullHeight = true;
  original.content[0].props.id = "SitePart-fixed";
  const before = structuredClone(original);
  assert.equal(pageShowsSitePart(original, "header"), false);
  assert.equal(pageShowsSitePart(original, "footer"), false);
  const withHeader = setPageSitePartVisibility(original, "header", true, () => "fixed");
  const withBoth = setPageSitePartVisibility(withHeader, "footer", true, () => "fixed");
  assert.equal(withBoth.content[0].props.id, "SitePart-fixed-2");
  assert.equal(withBoth.content.at(-1).props.id, "SitePart-fixed-3");
  assert.equal(withBoth.content[0].props.part, "header");
  assert.equal(withBoth.content.at(-1).props.part, "footer");
  for (const reference of [withBoth.content[0], withBoth.content.at(-1)]) {
    const rendered = boxStyle(reference.props.style);
    assert.equal(rendered.width, "100%");
    assert.equal(rendered.height, "auto");
    assert.equal(rendered.opacity, 1);
    assert.equal(rendered.fontSize, "24px");
    assert.equal(rendered.backgroundColor, "transparent");
  }
  assert.deepEqual(withBoth.content.slice(1, -1), original.content);
  assert.equal(withBoth.root.props.fullHeight, true);
  assert.equal(validDocument(withBoth), true);
  assert.equal(setPageSitePartVisibility(withBoth, "header", true), withBoth);
  assert.equal(setPageSitePartVisibility(withBoth, "footer", true), withBoth);
  assert.deepEqual(original, before);
  const sharedDocument = { ...original, root: { props: { partOnly: true } } };
  assert.equal(setPageSitePartVisibility(sharedDocument, "header", true), sharedDocument);
});

test("page switches recognize nested and legacy-zone references instead of adding duplicates", () => {
  const original = data();
  const footer = original.content.pop();
  original.content[0].props.content.push(footer);
  original.zones = {
    "hero:legacy": [
      { type: "SitePart", props: { id: "zone-header", part: "header", style: { marginTop: 9 } } },
    ],
  };
  const before = structuredClone(original);
  assert.equal(pageShowsSitePart(original, "header"), true);
  assert.equal(pageShowsSitePart(original, "footer"), true);
  const shown = setPageSitePartVisibility(original, "header", true, () => {
    throw new Error("An existing reference should retain its ID");
  });
  assert.equal(shown.content, original.content);
  assert.equal(shown.zones, original.zones);
  assert.equal(validDocument(shown), true);
  assert.deepEqual(original, before);
});

test("page visibility persists and copies independently; history snapshots restore references and shared designs", () => {
  const original = workspace();
  original.pages.push({ id: "about", name: "About", path: "/about", data: data() });
  const before = structuredClone(original);
  const repository = createWorkspaceRepository(memoryStorage());
  repository.load();
  repository.save(original);
  assert.deepEqual(repository.load().workspace, before);
  const document = setPageSitePartVisibility(
    setPageSitePartVisibility(original.pages[0].data, "header", true, () => "new-header"),
    "footer",
    false,
  );
  const changed = updateDocument(original, "page:home", document);
  repository.save(changed);
  const saved = repository.load().workspace;
  assert.equal(pageShowsSitePart(saved.pages[0].data, "header"), true);
  assert.equal(pageShowsSitePart(saved.pages[0].data, "footer"), false);
  assert.deepEqual(saved.parts, before.parts);
  assert.deepEqual(saved.pages[1], before.pages[1]);
  assert.deepEqual(saved.newsletter, before.newsletter);
  const copy = clonePageData(saved.pages[0].data, "visibility-copy");
  assert.equal(copy.root.props.showFooter, false);
  copy.root.props.showFooter = true;
  assert.equal(saved.pages[0].data.root.props.showFooter, false);
  const undone = updateDocument(saved, "page:home", before.pages[0].data);
  assert.deepEqual(undone, before);
  const redone = updateDocument(undone, "page:home", document);
  assert.deepEqual(redone, saved);
  assert.deepEqual(original, before);
  assert.equal(validDocument({ ...document, root: { props: { showHeader: "false" } } }), false);
  assert.equal(validDocument({ ...document, root: { props: { showFooter: 0 } } }), false);
});

function logoipsumNodes(document) {
  const nodes = [];
  const visit = (items) => {
    for (const item of items) {
      nodes.push(item);
      if (Array.isArray(item.props.content)) visit(item.props.content);
    }
  };
  visit(document.content);
  return nodes;
}

test("Logoipsum is a valid native-block template with linked global parts and independent customer copies", () => {
  const before = structuredClone(logoipsumTemplate);
  const registry = createTemplateRegistry([logoipsumTemplate]);
  const master = registry.get("logoipsum");
  assert.deepEqual(master.pages.map((page) => page.path), ["/", "/about", "/newsletter", "/contact", "/privacy", "/advertise"]);
  assert.deepEqual(
    master.pages[1].data.content.map(({ props }) => props.name),
    ["Global header", "About hero", "About values", "What we believe in", "Meet Our Team", "Team portraits", "Global footer"],
  );
  assert.equal(master.pages[0].data.content[0].props.part, "header");
  assert.equal(master.pages[0].data.content.at(-1).props.part, "footer");
  assert.ok(master.layouts.some((item) => item.id === "blank"));
  assert.ok(master.sections.some((item) => item.id === "hero"));
  assert.equal(JSON.stringify(master).includes("cloudline"), false);
  for (const document of [
    ...master.pages.map(({ data }) => data),
    master.parts.header,
    master.parts.footer,
    master.articleTemplate,
  ]) {
    assert.equal(validDocument(document), true);
    for (const node of logoipsumNodes(document))
      assert.doesNotThrow(() => boxStyle(node.props.style));
  }
  const first = createWebsiteCopy(master, workspace().newsletter, "logoipsum-a");
  const second = createWebsiteCopy(master, workspace().newsletter, "logoipsum-b");
  assert.equal(validWorkspace(first), true);
  assert.equal(validWorkspace(second), true);
  assert.notEqual(first.parts.header.content[0].props.id, second.parts.header.content[0].props.id);
  const menu = logoipsumNodes(first.parts.header).find((item) => item.type === "Menu");
  assert.equal(menu.props.items[0].pageId, first.pages[0].id);
  for (const copy of [first, second]) {
    const button = logoipsumNodes(copy.pages[0].data).find(
      (node) => node.type === "Button" && node.props.style.label === "More About Us",
    );
    assert.equal(button.props.pageId, copy.pages[1].id);
    for (const part of [copy.parts.header, copy.parts.footer]) {
      const aboutLink = logoipsumNodes(part)
        .filter((node) => node.type === "Menu")
        .flatMap((node) => node.props.items)
        .find((item) => item.href === "/about");
      assert.equal(aboutLink.pageId, copy.pages[1].id);
    }
  }
  first.parts.header.content[0].props.style.paddingLeft = 72;
  first.parts.footer.content[0].props.style.background = "#123456";
  assert.equal(second.parts.header.content[0].props.style.paddingLeft, 40);
  assert.equal(master.parts.footer.content[0].props.style.background, "#351211");
  assert.deepEqual(logoipsumTemplate, before);
});

test("existing Logoipsum drafts receive the static highlights without replacing other edits", () => {
  const master = createTemplateRegistry([logoipsumTemplate]).get("logoipsum");
  const draft = createWebsiteCopy(master, workspace().newsletter, "existing-logoipsum");
  draft.templateVersion = 3;
  const page = draft.pages[0];
  const original = page.data;
  const highlights = original.content.splice(2, 1)[0];
  const originalCss = ".my-hero { opacity: .9; }";
  original.root.props.customCss =
    "/* Logoipsum highlight cards */\n.logoipsum-highlight-card { border-block: 1px solid #CBD1D4 !important; }\n\n" +
    originalCss;
  original.content[1].props.name = "My edited hero";

  assert.equal(needsLogoipsumHomeUpdate(draft, pageView(page.id)), true);
  assert.equal(needsLogoipsumHomeUpdate(draft, "part:header"), false);
  assert.equal(
    needsLogoipsumHomeUpdate({ ...draft, templateVersion: master.version }, pageView(page.id)),
    false,
  );
  let nextId = 0;
  const updated = updateLogoipsumHighlights(original, () => "new-" + ++nextId);
  assert.equal(updated.content[1], original.content[1]);
  assert.equal(updated.content[3], original.content[2]);
  assert.equal(updated.content[2].props.name, highlights.props.name);
  assert.notEqual(updated.content[2].props.id, highlights.props.id);
  assert.equal(updated.root.props.customCss, originalCss);
  assert.equal(logoipsumTemplate.pages[0].data.root.props.customCss, undefined);
  const grid = logoipsumNodes(updated).find((block) => block.props.name === "Highlights grid");
  assert.deepEqual(
    [grid.props.style.columns, grid.props.style.columnsTablet, grid.props.style.columnsMobile],
    [2, 2, 1],
  );
  assert.equal(grid.props.content.length, 4);
  assert.equal(grid.props.style.gap, 0);
  assert.deepEqual(
    grid.props.content.map(({ props }) => [props.style.borderRightWidth, props.style.borderBottomWidth]),
    [[1, 1], [0, 1], [1, 0], [0, 0]],
  );
  assert.deepEqual(
    grid.props.content.map(({ props }) => {
      const mobile = resolveResponsiveStyle(props.style, "mobile");
      return [mobile.borderRightWidth, mobile.borderBottomWidth];
    }),
    [[0, 1], [0, 1], [0, 1], [0, 0]],
  );
  assert.equal(validDocument(updated), true);
  assert.equal(updateLogoipsumHighlights(updated), updated);

  const oldGrid = logoipsumNodes({ content: [highlights] }).find(
    (block) => block.props.name === "Highlights grid",
  );
  oldGrid.props.name = "Numbered highlights";
  oldGrid.props.style = { ...oldGrid.props.style, direction: "Horizontal", interaction: { enabled: true } };
  oldGrid.props.content[0].props.name = "My earlier card";
  const oldLayout = { ...original, content: [original.content[0], original.content[1], highlights, original.content[2]] };
  const converted = updateLogoipsumHighlights(oldLayout);
  const staticGrid = logoipsumNodes(converted).find((block) => block.props.name === "Highlights grid");
  assert.equal(converted.content[2].props.id, highlights.props.id);
  assert.equal(staticGrid.props.content[0].props.name, "My earlier card");
  assert.equal(staticGrid.props.style.interaction, undefined);
  assert.equal(staticGrid.props.style.direction, "Grid");
});

test("Logoipsum ships six latest demo posts and adds the grid to older copies only once", () => {
  const master = createTemplateRegistry([logoipsumTemplate]).get("logoipsum");
  const draft = createWebsiteCopy(master, workspace().newsletter, "logoipsum-reads-draft");
  const original = draft.pages[0].data;
  const goodReads = original.content.find((block) => block.props.name === "Good reads worth your time");
  const posts = logoipsumNodes({ content: [goodReads] }).find((block) => block.type === "Posts");
  assert.equal(posts.props.layout, "grid");
  assert.equal(posts.props.dataSource, "shared-demo");
  assert.deepEqual(posts.props.query, { source: "latest", count: 6, order: "newest", category: "", ids: [] });

  const highlights = original.content.find((block) => block.props.name === "More than just another email");
  const older = {
    ...original,
    content: original.content.filter((block) => block !== goodReads && block !== highlights),
  };
  let index = 0;
  const updated = updateLogoipsumHome(older, 4, () => "reads-" + ++index);
  assert.deepEqual(
    updated.content.filter((block) => block.props.name !== goodReads.props.name),
    older.content,
  );
  assert.equal(updated.content.at(-2).props.name, goodReads.props.name);
  assert.notEqual(updated.content.at(-2).props.id, goodReads.props.id);
  assert.equal(updateLogoipsumHome(updated, 4), updated);
  assert.equal(validDocument(updated), true);
});

test("Logoipsum adds Curiosity and About to existing drafts without replacing their pages or edits", () => {
  const master = createTemplateRegistry([logoipsumTemplate]).get("logoipsum");
  const draft = createWebsiteCopy(master, workspace().newsletter, "logoipsum-curiosity-draft");
  const [home, about] = draft.pages;
  const curiosity = home.data.content.find((block) => block.props.name === "Because curiosity deserves better");
  const otherBlocks = home.data.content.filter((block) => block !== curiosity);
  otherBlocks[1].props.name = "My hero";
  home.data = { ...home.data, content: otherBlocks };
  home.data.root.props.customCss = ".my-hero { opacity: .9; }";
  const saved = { ...draft, templateVersion: 5, pages: [home] };
  let index = 0;
  const updated = updateLogoipsumDraft(saved, saved.activeView, home.data, () => "curiosity-" + ++index);
  assert.equal(validWorkspace(updated), true);
  assert.equal(updated.activeView, saved.activeView);
  assert.equal(updated.templateVersion, logoipsumTemplateVersion);
  assert.equal(updated.parts, saved.parts);
  assert.equal(updated.pages[0].data.root, home.data.root);
  assert.equal(updated.pages[0].data.content[1], otherBlocks[1]);
  const updatedBlocks = updated.pages[0].data.content;
  assert.equal(updatedBlocks.at(-4).props.name, "Good reads worth your time");
  const inserted = updatedBlocks.at(-3);
  assert.equal(inserted.props.name, curiosity.props.name);
  assert.notEqual(inserted.props.id, curiosity.props.id);
  const button = logoipsumNodes({ content: [inserted] }).find((node) => node.type === "Button");
  const newAbout = updated.pages[1];
  assert.equal(newAbout.path, "/about");
  assert.equal(newAbout.data.content[1].props.name, "About hero");
  assert.equal(button.props.pageId, newAbout.id);
  assert.equal(updateLogoipsumDraft(updated, updated.activeView, home.data), updated);

  // A customer-authored About page and their choice to remove Good Reads are preserved.
  const existing = { ...about, templatePageId: undefined, name: "Our story" };
  const withoutReads = {
    ...home.data,
    content: otherBlocks.filter((block) => block.props.name !== "Good reads worth your time"),
  };
  const reused = updateLogoipsumDraft({ ...saved, pages: [home, existing] }, saved.activeView, withoutReads);
  assert.deepEqual(reused.pages.map((page) => page.path), ["/", "/about", "/newsletter", "/contact", "/privacy", "/advertise"]);
  assert.equal(reused.pages[1], existing);
  assert.equal(reused.pages[0].data.content.some((block) => block.props.name === "Good reads worth your time"), false);
  const linked = logoipsumNodes(reused.pages[0].data).find(
    (node) => node.type === "Button" && node.props.style.label === "More About Us",
  );
  assert.equal(linked.props.pageId, existing.id);
});

test("Logoipsum adds four featured posts to established drafts without restoring removed pages or sections", () => {
  const master = createTemplateRegistry([logoipsumTemplate]).get("logoipsum");
  const draft = createWebsiteCopy(master, workspace().newsletter, "logoipsum-featured-draft");
  const home = draft.pages[0];
  const original = home.data.content;
  const featured = original.at(-2);
  const widget = logoipsumNodes({ content: [featured] }).find((block) => block.type === "Posts");
  assert.equal(original.at(-3).props.name, "Because curiosity deserves better");
  assert.equal(featured.props.name, "Featured News");
  assert.equal(widget.props.layout, "lead-list");
  assert.equal(widget.props.dataSource, "shared-demo");
  assert.deepEqual(widget.props.query, { source: "featured", count: 4, order: "newest", category: "", ids: [] });

  home.data = { ...home.data, content: original.filter((block) => ![
    "Featured News",
    "Because curiosity deserves better",
  ].includes(block.props.name)) };
  const older = { ...draft, templateVersion: 6, pages: [home] };
  const updated = updateLogoipsumDraft(older, older.activeView, home.data);
  assert.equal(validWorkspace(updated), true);
  assert.deepEqual(updated.pages.map((page) => page.path), ["/", "/newsletter", "/contact", "/privacy", "/advertise"]);
  const blocks = updated.pages[0].data.content;
  assert.deepEqual(blocks.filter((block) => block.props.name !== "Featured News"), home.data.content);
  assert.equal(blocks.at(-2).props.name, "Featured News");
  assert.notEqual(blocks.at(-2).props.id, featured.props.id);
  assert.equal(updateLogoipsumDraft(updated, older.activeView, home.data), updated);
});

test("Logoipsum's newsletter archive uses the shared parts, demo posts, and category dropdown", () => {
  const copy = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-archive-check");
  const archive = copy.pages.find((page) => page.path === "/newsletter");
  assert.deepEqual(archive.data.content.map((block) => block.props.name),
    ["Global header", "Newsletter hero", "Article archive", "Global footer"]);
  const nodes = logoipsumNodes(archive.data);
  const hero = nodes.find((block) => block.props.name === "City tower banner");
  const posts = nodes.find((block) => block.type === "Posts");
  assert.equal(hero.props.style.backgroundImage, "/templates/logoipsum/newsletter/city-tower-hero.png");
  assert.equal(posts.props.layout, "alternating");
  assert.equal(posts.props.dataSource, "shared-demo");
  assert.equal(posts.props.archive.initialCount, 10);
  assert.equal(posts.props.archive.showCategoryFilter, true);
  const mainMenu = logoipsumNodes(copy.parts.header).find((block) => block.type === "Menu");
  assert.equal(mainMenu.props.items.find((item) => item.label === "Newsletter").pageId, archive.id);
  const explore = logoipsumNodes(copy.pages[0].data).find((block) => block.props.name === "Explore articles");
  assert.equal(explore.props.pageId, archive.id);
});

test("Logoipsum adds the archive to an older draft and preserves a page already using its URL", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-archive-draft");
  const existing = draft.pages.find((page) => page.path === "/newsletter");
  draft.pages = draft.pages.filter((page) => page.path !== "/newsletter");
  draft.templateVersion = 7;
  const home = draft.pages[0];
  home.data.content[1].props.name = "My home hero";
  const upgraded = updateLogoipsumDraft(draft, draft.activeView, home.data, () => "new-archive");
  assert.equal(validWorkspace(upgraded), true);
  assert.equal(upgraded.activeView, draft.activeView);
  assert.equal(upgraded.pages[0].data, home.data);
  assert.equal(upgraded.pages[1], draft.pages[1]);
  assert.equal(upgraded.parts, draft.parts);
  const archive = upgraded.pages.find((page) => page.path === "/newsletter");
  assert.equal(archive?.id, "new-archive");
  assert.equal(updateLogoipsumDraft(upgraded, upgraded.activeView, home.data), upgraded);

  const custom = { ...existing, templatePageId: undefined, name: "My newsletter" };
  const withCustom = { ...draft, pages: [...draft.pages, custom] };
  const unchanged = updateLogoipsumDraft(withCustom, draft.activeView, home.data);
  assert.equal(unchanged.pages.length, 6);
  assert.equal(unchanged.pages.find((page) => page.path === "/newsletter"), custom);
});

test("Logoipsum Contact uses an editable form and preserves existing contact pages", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-contact-draft");
  const contact = draft.pages.find((page) => page.path === "/contact");
  assert.deepEqual(contact.data.content.map((block) => block.props.name),
    ["Global header", "Contact hero", "Contact information and form", "Global footer"]);
  const form = logoipsumNodes(contact.data).find((block) => block.type === "Form");
  assert.equal(form.props.layout, "two-column");
  assert.deepEqual(form.props.fields.map(({ id, width }) => [id, width]),
    [["first-name", "half"], ["last-name", "half"], ["email", "full"], ["message", "full"]]);
  for (const part of [draft.parts.header, draft.parts.footer]) {
    const menuItems = logoipsumNodes(part).filter((block) => block.type === "Menu").flatMap((block) => block.props.items);
    assert.equal(menuItems.find((item) => item.label === "Contact").pageId, contact.id);
  }

  draft.templateVersion = 9;
  draft.pages = draft.pages.filter((page) => page !== contact);
  const home = draft.pages[0].data;
  const updated = updateLogoipsumDraft(draft, draft.activeView, home);
  assert.equal(validWorkspace(updated), true);
  assert.equal(updated.pages.filter((page) => page.path === "/contact").length, 1);
  assert.equal(updated.articleTemplate, draft.articleTemplate);
  assert.equal(updated.parts, draft.parts);

  const existing = { ...contact, templatePageId: undefined, name: "Get in touch" };
  const custom = updateLogoipsumDraft({ ...draft, pages: [...draft.pages, existing] }, draft.activeView, home);
  assert.equal(custom.pages.length, draft.pages.length + 1);
  assert.equal(custom.pages.find((page) => page.path === "/contact"), existing);
});

test("Logoipsum adds the privacy policy and links the footer without replacing authored pages", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-privacy-draft");
  const privacy = draft.pages.find((page) => page.path === "/privacy");
  const footerLinks = logoipsumNodes(draft.parts.footer).filter((block) => block.type === "Menu").flatMap((block) => block.props.items);
  assert.equal(footerLinks.find((item) => item.label === "Privacy policy").pageId, privacy.id);
  assert.deepEqual(privacy.data.content.map((block) => block.props.name),
    ["Global header", "Privacy hero", "Privacy policy content", "Global footer"]);

  draft.templateVersion = 10;
  draft.pages = draft.pages.filter((page) => page.path !== "/privacy" && page.path !== "/contact");
  const home = draft.pages[0].data;
  const updated = updateLogoipsumDraft(draft, draft.activeView, home);
  assert.equal(validWorkspace(updated), true);
  assert.equal(updated.pages.filter((page) => page.path === "/privacy").length, 1);
  assert.equal(updated.pages.some((page) => page.path === "/contact"), false);
  assert.equal(updated.parts, draft.parts);

  const existing = { ...privacy, templatePageId: undefined, name: "Our privacy policy" };
  const custom = updateLogoipsumDraft({ ...draft, pages: [...draft.pages, existing] }, draft.activeView, home);
  assert.equal(custom.pages.length, draft.pages.length + 1);
  assert.equal(custom.pages.find((page) => page.path === "/privacy"), existing);
});

test("Logoipsum adds its Advertise page without replacing existing pages, including custom Advertise pages", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-advertise-draft");
  const advertise = draft.pages.find((page) => page.path === "/advertise");
  const headerLinks = logoipsumNodes(draft.parts.header).filter((block) => block.type === "Menu").flatMap((block) => block.props.items);
  assert.equal(headerLinks.find((item) => item.label === "Advertise").pageId, advertise.id);
  const hero = advertise.data.content.find((section) => section.props.name === "Advertise hero");
  assert.equal(logoipsumNodes({ content: [hero] }).some((block) => block.type === "Button"), false);
  const form = logoipsumNodes(advertise.data).find((block) => block.type === "Form");
  assert.equal(form.props.fields.length, 7);
  assert.equal(form.props.fields.filter((field) => field.type === "select").length, 2);

  draft.templateVersion = 11;
  draft.pages = draft.pages.filter((page) => page.path !== "/advertise" && page.path !== "/privacy");
  const home = draft.pages[0].data;
  const updated = updateLogoipsumDraft(draft, draft.activeView, home);
  assert.equal(validWorkspace(updated), true);
  assert.equal(updated.pages.filter((page) => page.path === "/advertise").length, 1);
  assert.equal(updated.pages.some((page) => page.path === "/privacy"), false);
  assert.equal(updated.parts, draft.parts);

  const existing = { ...advertise, templatePageId: undefined, name: "Our advertising page" };
  const custom = updateLogoipsumDraft({ ...draft, pages: [...draft.pages, existing] }, draft.activeView, home);
  assert.equal(custom.pages.length, draft.pages.length + 1);
  assert.equal(custom.pages.find((page) => page.path === "/advertise"), existing);
});

test("Logoipsum maps published demo posts to their own pages and keeps their original bodies", () => {
  assert.equal(logoipsumDemoArticles.length, 18);
  assert.equal(new Set(logoipsumDemoArticles.map(logoipsumDemoArticleHref)).size, 18);
  for (const article of logoipsumDemoArticles) {
    assert.equal(findLogoipsumDemoArticle(article.slug), article);
    assert.ok(article.body.content.length > 0);
    assert.ok(logoipsumDemoArticleHref(article).endsWith("/" + article.slug));
  }
  assert.equal(findLogoipsumDemoArticle("missing-article"), undefined);
  const layout = logoipsumTemplate.articleTemplate;
  const nodes = logoipsumNodes(layout);
  assert.ok(nodes.some((block) => block.type === "ArticleCover"));
  assert.equal(nodes.filter((block) => block.type === "ArticleBody").length, 1);
  assert.equal(nodes.find((block) => block.type === "Posts").props.query.source, "related");
  assert.equal(layout.content[0].props.part, "header");
  assert.equal(layout.content.at(-1).props.part, "footer");
});

test("Logoipsum updates untouched article layouts and preserves edited layouts or deleted archives", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-article-layout");
  draft.templateVersion = 8;
  draft.pages = draft.pages.filter((page) => page.path !== "/newsletter");
  draft.articleTemplate = clonePageData(legacyLogoipsumArticle, "legacy-article-layout");
  const home = draft.pages[0].data;
  const updated = updateLogoipsumDraft(draft, draft.activeView, home);
  assert.ok(logoipsumNodes(updated.articleTemplate).some((block) => block.type === "ArticleCover"));
  assert.equal(validWorkspace(updated), true);
  assert.equal(updated.pages.some((page) => page.path === "/newsletter"), false);
  const edited = clonePageData(legacyLogoipsumArticle, "custom-article-layout");
  edited.content[1].props.style.padding = 64;
  const custom = updateLogoipsumDraft({ ...draft, articleTemplate: edited }, draft.activeView, home);
  assert.equal(custom.articleTemplate, edited);
});

test("Logoipsum updates the old blank About page once and keeps authored content", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-about-draft");
  const about = draft.pages[1];
  const view = pageView(about.id);
  draft.logoipsumAboutRevision = undefined;
  for (const part of Object.values(draft.parts))
    for (const node of logoipsumNodes(part))
      if (node.type === "Menu")
        for (const item of node.props.items)
          if (item.href === "/about") delete item.pageId;
  const blank = clonePageData(logoipsumTemplate.layouts[0].data, about.id);
  blank.root.props.title = "Our story";
  about.data = blank;

  const updated = updateLogoipsumAboutDraft(draft, view, blank);
  assert.equal(validWorkspace(updated), true);
  assert.equal(updated.pages[0], draft.pages[0]);
  assert.equal(updated.pages[1].data.root.props.title, blank.root.props.title);
  assert.equal(pageCssError(updated.pages[1].data.root.props.customCss), undefined);
  assert.deepEqual(
    updated.pages[1].data.content.map(({ props }) => props.name),
    ["Global header", "About hero", "About values", "What we believe in", "Meet Our Team", "Team portraits", "Global footer"],
  );
  const cards = logoipsumNodes(updated.pages[1].data).filter(
    (node) => node.props.style.justifyContent === "space-between",
  );
  assert.equal(cards.length, 3);
  for (const part of Object.values(updated.parts)) {
    const link = logoipsumNodes(part).flatMap((node) => node.props.items ?? [])
      .find((item) => item.href === "/about");
    assert.equal(link.pageId, about.id);
  }

  assert.equal(updateLogoipsumAboutDraft(updated, view, blank), updated);
  const authored = structuredClone(blank);
  authored.content[1].props.content = [cards[0]];
  const preserved = updateLogoipsumAboutDraft(draft, view, authored);
  assert.equal(preserved.pages[1].data, authored);
});

test("Logoipsum adds editable belief cards and scoped CSS once to an existing About draft", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-beliefs-draft");
  draft.logoipsumAboutRevision = 1;
  const about = draft.pages[1];
  const view = pageView(about.id);
  const authorCss = "/* Author styles */\n.about-copy { color: #17344A; }";
  about.data.root.props.customCss = authorCss;
  const old = about.data.content.filter(({ props }) => props.name !== "What we believe in");
  old[2].props.style.paddingLeft = 51;
  about.data.content = old;
  const updated = updateLogoipsumAboutDraft(draft, view, about.data);
  const next = updated.pages[1].data;
  assert.equal(validWorkspace(updated), true);
  assert.equal(updated.parts, draft.parts);
  assert.equal(next.content[2], old[2]);
  assert.equal(next.content.at(-1), old.at(-1));
  assert.equal(next.content[3].props.name, "What we believe in");
  const cards = logoipsumNodes(next).filter((node) => node.props.style.cssClass === "logoipsum-belief-card");
  assert.equal(cards.length, 4);
  assert.equal(new Set(cards.map((card) => card.props.style.backgroundImage)).size, 4);
  assert.ok(next.root.props.customCss.startsWith(authorCss));
  assert.equal(pageCssError(next.root.props.customCss), undefined);
  assert.equal(updateLogoipsumAboutDraft(updated, view, about.data), updated);
});

test("Logoipsum replaces only stock belief photos in saved About drafts", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-belief-photos");
  draft.logoipsumAboutRevision = 2;
  const about = draft.pages[1];
  const view = pageView(about.id);
  const cards = logoipsumNodes(about.data).filter(
    (node) => node.props.style.cssClass === "logoipsum-belief-card",
  );
  const expected = cards.map((card) => card.props.style.backgroundImage);
  const placeholders = ["landscape", "portrait", "square", "wide"];
  cards.forEach((card, index) => {
    card.props.style.backgroundImage = "/demo-content/articles/article-" + placeholders[index] + ".svg";
  });
  cards[1].props.style.backgroundImage = "/uploads/my-belief-photo.png";
  cards[2].props.name = "My edited card";
  cards[3].props.style.backgroundPosition = "left top";
  const updated = updateLogoipsumAboutDraft(draft, view, about.data);
  const next = updated.pages[1].data;
  const replaced = logoipsumNodes(next).filter(
    (node) => node.props.style.cssClass === "logoipsum-belief-card",
  );
  assert.deepEqual(
    replaced.map((card) => card.props.style.backgroundImage),
    [expected[0], "/uploads/my-belief-photo.png", expected[2], expected[3]],
  );
  assert.equal(replaced[2].props.name, "My edited card");
  assert.equal(replaced[3].props.style.backgroundPosition, "left top");
  assert.equal(next.root, about.data.root);
  assert.equal(validWorkspace(updated), true);

  const withoutCards = {
    ...about.data,
    content: about.data.content.filter((block) => block.props.name !== "What we believe in"),
  };
  assert.equal(updateLogoipsumAboutDraft(draft, view, withoutCards).pages[1].data, withoutCards);
});

test("Logoipsum adds the team carousel and connects the footer in established About drafts", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "logoipsum-team-draft");
  draft.logoipsumAboutRevision = 3;
  const about = draft.pages[1];
  about.data.content = about.data.content.filter((block) =>
    !["Meet Our Team", "Team portraits"].includes(block.props.name),
  );
  const link = logoipsumNodes(draft.parts.footer)
    .flatMap((block) => block.props.items ?? []).find((item) => item.label === "Our team");
  delete link.pageId;
  link.href = "/about#team";

  const view = pageView(about.id);
  const updated = updateLogoipsumAboutDraft(draft, view, about.data);
  const next = updated.pages[1].data;
  const section = next.content.at(-3);
  const portraits = next.content.at(-2);
  const carousel = logoipsumNodes(next).find((block) => block.props.name === "Team carousel");
  assert.equal(section.props.name, "Meet Our Team");
  assert.equal(portraits.props.name, "Team portraits");
  assert.equal(portraits.props.content[0], carousel);
  assert.equal(carousel.props.source, "custom");
  assert.equal(carousel.props.settings.layout, "center");
  assert.equal(carousel.props.settings.slideAlignment, "bottom");
  assert.equal(carousel.props.settings.infinite, true);
  assert.equal(carousel.props.settings.arrowPlacement, "top-right");
  assert.equal(carousel.props.settings.slidesToMove, 1);
  assert.equal(carousel.props.content[carousel.props.settings.startingSlide - 1].props.name, "Olivia Bennett card");
  assert.ok(carousel.props.content.every((block) => block.type === "Container"));
  assert.equal(next.root, about.data.root);

  const newLink = logoipsumNodes(updated.parts.footer)
    .flatMap((block) => block.props.items ?? []).find((item) => item.label === "Our team");
  assert.equal(newLink.pageId, about.id);
  assert.equal(newLink.href, "#" + section.props.anchor);
  assert.equal(updateLogoipsumAboutDraft(updated, view, about.data), updated);
});

test("Logoipsum enables infinite team slides in existing drafts without restoring removed sections", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "infinite-team-draft");
  draft.logoipsumAboutRevision = 4;
  const about = draft.pages[1];
  const view = pageView(about.id);
  const team = about.data.content.find((block) => block.props.name === "Meet Our Team");
  const carousel = logoipsumNodes(about.data).find((block) => block.props.name === "Team carousel");
  delete carousel.props.settings.infinite;
  carousel.props.settings.startingSlide = 5;
  carousel.props.content[0].props.name = "Custom team member";

  const updated = updateLogoipsumAboutDraft(draft, view, about.data);
  const next = logoipsumNodes(updated.pages[1].data).find((block) => block.props.id === carousel.props.id);
  assert.equal(next.props.settings.infinite, true);
  assert.equal(next.props.settings.startingSlide, 5);
  assert.equal(next.props.content, carousel.props.content);
  assert.equal(next.props.content[0].props.name, "Custom team member");
  assert.equal(validWorkspace(updated), true);
  assert.equal(carousel.props.settings.infinite, undefined);

  carousel.props.settings.infinite = false;
  assert.equal(updateLogoipsumAboutDraft(draft, view, about.data).pages[1].data, about.data);
  const removed = {
    ...about.data,
    content: about.data.content.filter((block) => block !== team && block.props.name !== "Team portraits"),
  };
  assert.equal(updateLogoipsumAboutDraft(draft, view, removed).pages[1].data, removed);
});

test("Logoipsum updates default team portraits in saved drafts and preserves custom images", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "team-portraits-draft");
  draft.logoipsumAboutRevision = 5;
  const about = draft.pages[1];
  const carousel = logoipsumNodes(about.data).find((block) => block.props.name === "Team carousel");
  const portraits = logoipsumNodes({ content: [carousel] }).filter((block) => block.type === "Image");
  const filenames = portraits.map((block) => block.props.src.split("/").at(-1));
  assert.deepEqual(filenames.map(decodeURIComponent), [
    "image 44.png",
    "portrait-cheerful-handsome-man-plaid-shirt-looking-camera-smiling-grey-wall 1.png",
    "beautifull-caucasian-woman-with-curly-hair-smiles-isolated 1.png",
    "attractive-girl-portrait-white-shirt 1.png",
    "image 43.png",
  ]);

  const placeholder = "/templates/logoipsum/about/team-portrait-placeholder.svg";
  for (const portrait of portraits) {
    portrait.props.src = placeholder;
    portrait.props.style.alt = "Team portrait placeholder";
  }
  portraits[1].props.src = "/uploads/custom-portrait.png";
  portraits[2].props.style.alt = "Custom portrait description";
  carousel.props.settings.infinite = false;
  carousel.props.content[0].props.name = "Edited card";

  const next = updateLogoipsumAboutDraft(draft, pageView(about.id), about.data);
  const updated = logoipsumNodes(next.pages[1].data).find((block) => block.props.id === carousel.props.id);
  const images = logoipsumNodes({ content: [updated] }).filter((block) => block.type === "Image");
  assert.deepEqual(images.map((block) => block.props.src.split("/").at(-1)),
    [filenames[0], "custom-portrait.png", ...filenames.slice(2)]);
  assert.equal(images[0].props.style.alt, "Noah Reed");
  assert.equal(images[2].props.style.alt, "Custom portrait description");
  assert.equal(portraits[0].props.src, placeholder);
  assert.equal(updated.props.content[0].props.name, "Edited card");
  assert.equal(updated.props.settings, carousel.props.settings);
  assert.equal(validWorkspace(next), true);
});

test("Logoipsum gives the saved team carousel its own section and retains the intro anchor", () => {
  const draft = createWebsiteCopy(logoipsumTemplate, workspace().newsletter, "team-sections-draft");
  draft.logoipsumAboutRevision = 6;
  const about = draft.pages[1];
  const data = about.data;
  const team = data.content.find((block) => block.props.name === "Meet Our Team");
  const portraits = data.content.find((block) => block.props.name === "Team portraits");
  const [carousel] = portraits.props.content;
  team.props.content[1].props.text = "Our edited team heading";
  team.props.style.paddingBottom = 64;
  team.props.content.push(carousel);
  carousel.props.settings.startingSlide = 5;
  data.content = data.content.filter((block) => block !== portraits);

  const next = updateLogoipsumAboutDraft(draft, pageView(about.id), data);
  const [intro, gallery] = next.pages[1].data.content.slice(-3, -1);
  assert.equal(intro.props.id, team.props.id);
  assert.equal(intro.props.anchor, team.props.anchor);
  assert.equal(intro.props.content[1].props.text, "Our edited team heading");
  assert.equal(intro.props.content.length, 3);
  assert.equal(intro.props.style.paddingLeft, team.props.style.paddingLeft);
  assert.equal(gallery.props.name, "Team portraits");
  assert.equal(gallery.props.style.widthMode, "Fill");
  assert.equal(gallery.props.style.padding, 0);
  assert.equal(gallery.props.content[0], carousel);
  assert.equal(gallery.props.content[0].props.settings.startingSlide, 5);
  assert.equal(next.parts.footer, draft.parts.footer);
  assert.equal(validWorkspace(next), true);
});

test("Logoipsum exposes real editable artwork, responsive layout and text-only signup buttons", () => {
  const hero = logoipsumTemplate.pages[0].data.content[1];
  const title = logoipsumNodes({ content: [hero] }).find((item) => item.type === "Heading");
  assert.equal(hero.props.style.backgroundImage, "/templates/logoipsum/hero/architecture.png");
  assert.equal(resolveResponsiveStyle(hero.props.style, "mobile").paddingLeft, 24);
  assert.equal(resolveResponsiveStyle(title.props.style, "mobile").fontSize, 43);
  assert.equal(title.props.text, "Better ideas.\nMeaningful\nexperiences.");
  const header = logoipsumTemplate.parts.header.content[0];
  assert.equal(resolveResponsiveStyle(header.props.style, "mobile").direction, "Horizontal");
  const footerNodes = logoipsumNodes(logoipsumTemplate.parts.footer);
  assert.equal(footerNodes.filter((item) => item.type === "Image").length, 3);
  assert.equal(footerNodes.filter((item) => item.type === "Logo").length, 4);
  const signups = [...logoipsumNodes({ content: [hero] }), ...footerNodes].filter(
    (item) => item.type === "SubscribeForm",
  );
  assert.equal(signups.length, 2);
  assert.ok(
    signups.every((item) => item.props.showIcon === false && item.props.label === "Subscribe"),
  );
  assert.ok(footerNodes.some((item) => item.props.anchor === "subscribe"));
  for (const asset of logoipsumTemplate.assets) {
    const content = readLogoipsumAsset(new URL(`../../../public${asset.src}`, import.meta.url));
    assert.ok(content.length > 0);
    if (asset.src.endsWith(".png")) {
      assert.equal(content.subarray(1, 4).toString(), "PNG");
      const minimumHeight = asset.id === "emailLogo" ? 40 : 100;
      assert.ok(content.readUInt32BE(16) > 100 && content.readUInt32BE(20) > minimumHeight);
    } else if (asset.src.endsWith(".webp")) {
      assert.equal(content.toString("ascii", 0, 4), "RIFF");
      assert.equal(content.toString("ascii", 8, 12), "WEBP");
    } else {
      assert.match(content.toString(), /<svg/);
      assert.doesNotMatch(content.toString(), /<script|<foreignObject|javascript:/i);
    }
  }
});

test("Logoipsum creation, edits and browser persistence leave the previous website and template unchanged", () => {
  const current = workspace();
  const before = structuredClone(current);
  const registry = createTemplateRegistry([logoipsumTemplate]);
  const copy = createWebsiteCopy(registry.get("logoipsum"), current.newsletter, "logoipsum-saved");
  const storage = memoryStorage();
  const repository = createWorkspaceRepository(storage);
  repository.load();
  repository.save(copy);
  const loaded = repository.load().workspace;
  assert.equal(loaded.templateId, "logoipsum");
  assert.equal(loaded.templateVersion, logoipsumTemplate.version);
  const hidden = setPageSitePartVisibility(loaded.pages[0].data, "footer", false);
  const edited = updateDocument(loaded, pageView(loaded.pages[0].id), hidden);
  repository.save(edited);
  assert.equal(repository.load().workspace.pages[0].data.root.props.showFooter, false);
  const undo = updateDocument(edited, pageView(loaded.pages[0].id), loaded.pages[0].data);
  assert.deepEqual(undo, loaded);
  assert.deepEqual(current, before);
  assert.equal(registry.get("logoipsum").pages[0].data.root.props.showFooter, undefined);
});

test("syncing to the API sends only what changed, in a safe order", async () => {
  const { planSync, applyOp, renamePageId } = await import("./remote-sync.ts");
  const doc = (title) => ({ root: { props: { title } }, content: [] });
  const header = {
    root: { props: {} },
    content: [{ type: "Menu", props: { items: [{ label: "About", pageId: "local-1" }] } }],
  };
  const saved = {
    schemaVersion: 1,
    templateId: "cloudline",
    pages: [
      { id: "home", name: "Home", path: "/", data: doc("Home") },
      { id: "about", name: "About", path: "/about", data: doc("About") },
      { id: "old", name: "Old", path: "/old", data: doc("Old") },
    ],
    parts: { header: doc("h"), footer: doc("f") },
    articleTemplate: doc("a"),
    newsletter: doc("n"),
    activeView: "page:home",
  };
  assert.deepEqual(planSync(saved, saved), [], "nothing changed, nothing sent");

  const edited = {
    ...saved,
    pages: [
      saved.pages[0],
      { ...saved.pages[1], name: "About us", data: doc("About us") },
      { id: "local-1", name: "Team", path: "/team", data: doc("Team") },
    ],
    parts: { ...saved.parts, header },
  };
  const ops = planSync(saved, edited);
  assert.deepEqual(
    ops.map((op) => op.kind),
    ["delete", "update", "create", "part"],
  );
  assert.deepEqual(Object.keys(ops[1].changes), ["title", "data"]);
  assert.equal(ops[3].part, "header");

  // Replaying the results converges: nothing left to send.
  let next = saved;
  for (const op of ops) next = applyOp(next, op, op.kind === "create" ? "server-9" : undefined);
  const live = renamePageId(edited, "local-1", "server-9");
  assert.equal(live.parts.header.content[0].props.items[0].pageId, "server-9");
  assert.equal(live.pages[0].data, saved.pages[0].data, "untouched pages keep their documents");
  const rest = planSync({ ...next, parts: { ...next.parts, header: live.parts.header } }, live);
  assert.deepEqual(rest, []);

  // Moving a page sends the order.
  const moved = { ...saved, pages: [saved.pages[0], saved.pages[2], saved.pages[1]] };
  assert.deepEqual(planSync(saved, moved), [{ kind: "order", ids: ["home", "old", "about"] }]);
});

test("editing page SEO saves both the existing API fields and sharing settings", async () => {
  const { planSync, applyOp } = await import("./remote-sync.ts");
  const saved = workspace();
  const first = saved.pages[0];
  const data = { ...first.data, root: {
    props: { ...first.data.root.props, seoTitle: "Reader stories", sharingImageUrl: "https://example.org/cover.jpg", allowIndexing: false },
  } };
  const edited = { ...saved, pages: [{ ...first, data }, ...saved.pages.slice(1)] };
  const ops = planSync(saved, edited);
  assert.deepEqual(ops, [{ kind: "update", id: first.id, changes: { data, seoTitle: "Reader stories" } }]);
  assert.deepEqual(planSync(applyOp(saved, ops[0]), edited), []);
  assert.equal(planSync(edited, saved)[0].changes.seoTitle, null);
});

test("site appearance saves once per site and survives edits from older header sessions", async () => {
  const { planSync, applyOp } = await import("./remote-sync.ts");
  const { readSiteAppearance, saveSiteAppearance } = await import("../../puck/website/site-appearance.ts");
  const saved = workspace();
  const appearance = { colors: [{ source: "#2370D5", value: "#A43157" }], headingFont: "Georgia" };
  const header = saveSiteAppearance(saved.parts.header, appearance);
  const edited = { ...saved, parts: { ...saved.parts, header } };
  const ops = planSync(saved, edited);
  assert.deepEqual(ops, [{ kind: "part", part: "header", data: header }]);
  assert.deepEqual(planSync(applyOp(saved, ops[0]), edited), []);

  const stale = structuredClone(saved.parts.header);
  stale.content[0].props.name = "New header";
  const afterHeaderEdit = updateDocument(edited, "part:header", stale);
  assert.equal(afterHeaderEdit.parts.header.content[0].props.name, "New header");
  assert.deepEqual(readSiteAppearance(afterHeaderEdit.parts.header), appearance);
  const repo = createWorkspaceRepository(memoryStorage());
  repo.save(afterHeaderEdit);
  assert.deepEqual(readSiteAppearance(repo.load().workspace.parts.header), appearance);
  assert.equal(afterHeaderEdit.pages, saved.pages);
  assert.equal(afterHeaderEdit.newsletter, saved.newsletter);
});

test("a phone starts on the canvas and opens at most one panel over it", () => {
  assert.deepEqual(openPanels(true, "none", true), { side: false, settings: false });
  assert.deepEqual(openPanels(true, "side", true), { side: true, settings: false });
  assert.deepEqual(openPanels(true, "settings", true), { side: false, settings: true });
});

test("wider screens keep the settings beside the canvas and their own side panel choice", () => {
  assert.deepEqual(openPanels(false, "none", true), { side: true, settings: true });
  assert.deepEqual(openPanels(false, "settings", false), { side: false, settings: true });
});

/** The settings a widget lists in the panel, read from its source because tests can't load .tsx. */
function widgetFields(file) {
  const source = ts.createSourceFile(file, readFileSync(new URL(file, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const text = (node) => (ts.isStringLiteral(node) ? node.text : undefined);
  (function visit(node, inList) {
    if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.initializer)) {
      const name = node.name.getText(source);
      const own = Object.fromEntries(node.initializer.properties.filter(ts.isPropertyAssignment)
        .map((property) => [property.name.getText(source), text(property.initializer)]));
      if (["text", "textarea", "number", "select", "radio", "array", "object"].includes(own.type))
        if (inList || !FIELDS_SHOWN_ELSEWHERE.includes(name)) found.push({ name: `${file} ${name}`, label: own.label });
      if (name === "arrayFields" || name === "objectFields") inList = true;
    }
    ts.forEachChild(node, (child) => visit(child, inList));
  })(source, false);
  return found;
}

test("every widget setting has a plain label", () => {
  const files = ["config", "builder-config", "testimonials", "team-carousel"].map((file) => `../../puck/website/${file}.tsx`);
  for (const file of files)
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /<(input|select|textarea)\s+aria-label/,
      `${file} has a setting whose label can't be seen`);
  const fields = files.flatMap(widgetFields);
  assert.ok(fields.length > 80, `only ${fields.length} settings found`);
  for (const { name, label } of fields) {
    assert.match(label ?? "", /^[A-Z]/, `${name} shows its code name`);
    assert.doesNotMatch(label, /colour|radius|demo|dummy|\(px\)|\(ms\)/i, name);
  }
});

test("on/off settings are switches that show what the widget does", () => {
  assert.equal(isOnOff([{ value: true }, { value: false }]), true);
  assert.equal(isOnOff([{ value: 400 }, { value: 700 }]), false);
  const defaults = { showDate: true, archive: { showSearch: true }, settings: { infinite: false } };
  // Older pages have no value for a newer setting.
  assert.equal(switchedOn(undefined, defaults, "showDate"), true);
  assert.equal(switchedOn(undefined, defaults, "archive.showSearch"), true);
  assert.equal(switchedOn(undefined, defaults, "settings.infinite"), false);
  assert.equal(switchedOn(false, defaults, "archive.showSearch"), false);
  assert.equal(switchedOn(undefined, undefined, "missing.setting"), false);
  const panel = readFileSync(new URL("./style-inspector.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(panel, /"(Enabled|Disabled|Shown|Hidden)", "(Enabled|Disabled|Shown|Hidden)"/);
});

test("sample articles are offered only where a page already uses them", () => {
  assert.deepEqual(articleSourceOptions().map(({ label }) => label), ["Your articles"]);
  assert.deepEqual(articleSourceOptions("publication").map(({ label }) => label), ["Your articles"]);
  for (const source of ["shared-demo", "demo", "placeholder"])
    assert.deepEqual(articleSourceOptions(source), [
      { label: "Your articles", value: "publication" }, { label: "Sample articles", value: source },
    ]);
});

test("Noma applies six pages with independently editable archives and shared parts", async () => {
  const { nomaTemplate } = await import("../../puck/website/templates/noma/template.ts");
  const first = createWebsiteCopy(nomaTemplate, workspace().newsletter, "noma-first");
  const second = createWebsiteCopy(nomaTemplate, workspace().newsletter, "noma-second");
  assert.deepEqual(first.pages.map(({ path }) => path), ["/", "/newsletter", "/advertise", "/about", "/contact", "/privacy"]);
  assert.ok(first.pages.every(({ data }) => data.content[0].props.part === "header" && data.content.at(-1).props.part === "footer"));
  const header = logoipsumNodes(first.parts.header);
  const brand = header.find(({ props }) => props.name === "Noma brand");
  assert.equal(brand.props.style.justifyContent, "start");
  assert.equal(header.filter(({ type }) => type === "Account").length, 1);
  const navigation = header.find(({ type }) => type === "Menu");
  assert.equal(navigation.props.items.find(({ label }) => label === "Contact").pageId, first.pages[4].id);
  assert.deepEqual(navigation.props.items.find(({ label }) => label === "Newsletter"), {
    label: "Newsletter", href: "/newsletter", pageId: first.pages[1].id,
  });
  const advertising = logoipsumNodes(first.pages[2].data);
  assert.equal(advertising.find(({ props }) => props.name === "engagement heading").type, "Columns");
  assert.equal(advertising.find(({ props }) => props.name === "Collaborate and launch").props.content.length, 2);
  const archive = (site) => logoipsumNodes(site.pages[1].data).find(({ type }) => type === "Posts").props;
  assert.equal(archive(first).layout, "archive-grid");
  assert.equal(archive(first).dataSource, "shared-demo");
  archive(first).archive.searchPlaceholder = "Search this copy";
  assert.equal(archive(second).archive.searchPlaceholder, "Search newsletters");
  assert.ok(logoipsumNodes(first.pages[4].data).some(({ type }) => type === "Form"));
  assert.ok(logoipsumNodes(first.articleTemplate).some(({ type }) => type === "ArticleBody"));
  assert.equal(pageCssError(first.pages[0].data.root.props.customCss), undefined);
  assert.match(first.pages[0].data.root.props.customCss, /min\(27%, 367px\)/);
});

test("Veeera saves independent editable copies of its archive and shared parts", async () => {
  const { veeeraTemplate } = await import("../../puck/website/templates/veeera/template.ts");
  const template = createTemplateRegistry([veeeraTemplate]).get("veeera");
  const first = createWebsiteCopy(template, workspace().newsletter, "veeera-first");
  const second = createWebsiteCopy(template, workspace().newsletter, "veeera-second");
  assert.deepEqual(first.pages.map(({ path }) => path), ["/", "/newsletter", "/about", "/advertise", "/privacy", "/terms"]);
  assert.ok(first.pages.every(({ data }) => data.content[0].props.part === "header" && data.content.at(-1).props.part === "footer"));
  assert.ok(logoipsumNodes(first.parts.header).some(({ type }) => type === "Account"));
  const menu = logoipsumNodes(first.parts.header).find(({ type }) => type === "Menu");
  assert.equal(menu.props.items.find(({ label }) => label === "Contact").pageId, first.pages[3].id);
  assert.equal(pageCssError(first.pages[1].data.root.props.customCss), undefined);
  const archive = (site) => logoipsumNodes(site.pages[1].data).find(({ type }) => type === "Posts");
  assert.equal(archive(first).props.layout, "archive-grid");
  assert.equal(archive(first).props.dataSource, "shared-demo");
  assert.equal(archive(first).props.archive.showSearch, true);
  assert.equal(archive(first).props.archive.showLoadMore, true);
  assert.notEqual(archive(first).props.id, archive(second).props.id);
  archive(first).props.query.count = 6;
  assert.equal(archive(second).props.query.count, 18);
  assert.ok(logoipsumNodes(first.articleTemplate).some(({ type }) => type === "ArticleBody"));
});

test("Journia creates independent page, form and shared layout documents", async () => {
  const { journiaTemplate } = await import("../../puck/website/templates/journia/template.ts");
  const first = createWebsiteCopy(journiaTemplate, workspace().newsletter, "journia-first");
  const second = createWebsiteCopy(journiaTemplate, workspace().newsletter, "journia-second");
  assert.deepEqual(first.pages.map(({ path }) => path), ["/", "/newsletter", "/about", "/advertise", "/privacy", "/terms"]);
  assert.ok(first.pages.every(({ data }) => data.content[0].props.part === "header" && data.content.at(-1).props.part === "footer"));
  assert.equal(pageCssError(first.pages[1].data.root.props.customCss), undefined);
  const header = logoipsumNodes(first.parts.header);
  assert.equal(header[0].type, "Container");
  assert.equal(header.filter(({ type }) => type === "Account").length, 1);
  const navigation = header.find(({ type }) => type === "Menu");
  assert.equal(navigation.props.items.find(({ label }) => label === "Contact").href, "/advertise#inquiry");
  const subscribe = header.find(({ type, props }) => type === "Button" && props.style.label === "Subscribe");
  assert.equal(subscribe.props.style.url, "/#subscribe");
  assert.equal(subscribe.props.pageId, first.pages[0].id);
  assert.ok(logoipsumNodes(first.articleTemplate).some(({ type }) => type === "ArticleBody"));
  const latest = logoipsumNodes(first.pages[0].data).find(({ props }) => props.style?.cssClass === "journia-latest");
  assert.equal(latest.props.layout, "grid");
  assert.equal(latest.props.cardAppearance, "editorial");
  assert.equal(latest.props.query.count, 4);
  const signup = first.pages[0].data.content.find(({ props }) => props.anchor === "subscribe");
  const footer = first.parts.footer.content[0];
  assert.equal(signup.props.style.maxWidth, 0);
  assert.equal(footer.props.style.maxWidth, 0);
  assert.equal(footer.props.style.background, signup.props.style.background);
  const archive = (site) => logoipsumNodes(site.pages[1].data).find(({ type }) => type === "Posts").props;
  assert.equal(archive(first).layout, "archive-grid");
  assert.equal(archive(first).cardAppearance, "overlay");
  assert.equal(archive(first).dataSource, "shared-demo");
  assert.equal(archive(first).archive.showSearch, true);
  assert.equal(archive(first).archive.showCategoryFilter, true);
  assert.equal(archive(first).archive.showLoadMore, true);
  assert.notEqual(archive(first).id, archive(second).id);
  archive(first).query.count = 6;
  assert.equal(archive(second).query.count, 18);
  const aboutNodes = logoipsumNodes(first.pages[2].data);
  const lead = aboutNodes.find(({ props }) => props.anchor === "wide-photo");
  assert.equal(lead.type, "Section");
  assert.ok(lead.props.style.marginTop < 0);
  assert.ok(lead.props.style.responsive.mobile.marginTop < 0);
  assert.equal(lead.props.content[0].type, "Image");
  const story = aboutNodes.find(({ props }) => props.anchor === "our-story");
  for (const { props } of story.props.content) {
    assert.equal(props.style.columns, 3);
    assert.equal(props.style.columnsMobile, 1);
    const wideBlock = props.content.find(({ props }) => props.style.columnSpan === 2);
    assert.equal(wideBlock.props.style.responsive.mobile.columnSpan, 1);
  }
  const { data: advertising } = first.pages[3];
  const placements = advertising.content.find(({ props }) => props.anchor === "ad-spots");
  const [, placementGrid] = placements.props.content;
  assert.equal(placementGrid.props.style.columnsMobile, 1);
  const artwork = [];
  for (const { props } of placementGrid.props.content) {
    const [preview, details] = props.content;
    const [paper] = preview.props.content;
    const ad = paper.props.content.findIndex(({ props }) => props.text === "Your ad");
    artwork.push([ad, paper.props.content[ad].props.style.height]);
    assert.equal(details.props.content[1].type, "RichText");
    assert.equal(details.props.content[2].props.style.label, "Ask for a price");
    assert.equal(details.props.content[2].props.style.url, "#inquiry");
  }
  assert.deepEqual(artwork, [[1, 112], [4, 80], [6, 34]]);
  const process = advertising.content.find(({ props }) => props.anchor === "ad-process");
  assert.equal(process.props.style.maxWidth, 0);
  const [columns] = process.props.content;
  assert.equal(columns.type, "Columns");
  assert.ok(columns.props.columnLayout.desktop[0] < columns.props.columnLayout.desktop[1]);
  assert.deepEqual(columns.props.columnLayout.mobile, [100]);
  const [intro, steps] = columns.props.content;
  assert.equal(intro.props.content[1].props.text, "From first email to first ad in about a week.");
  assert.deepEqual(steps.props.content.map(({ props }) => props.style.borderBottomWidth), [1, 1, 0]);
  assert.ok(steps.props.content.every(({ props }) => props.style.responsive.mobile.direction === "Horizontal"));
  assert.equal(pageCssError(advertising.root.props.customCss), undefined);
  const form = (site) => logoipsumNodes(site.pages[3].data).find(({ type }) => type === "Form").props;
  form(first).fields[0].label = "Your full name";
  assert.equal(form(second).fields[0].label, "Name");
});
