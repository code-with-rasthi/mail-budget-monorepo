import test from "node:test";
import assert from "node:assert/strict";
import {
  migrateFlywillWorkspace,
  FLYWILL_LAYOUT_REVISION,
} from "../../puck/website/templates/flywill/migrations.ts";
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
  documentFor,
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
          { type: "Button", props: { id: "button", style: { url: "#top" }, href: "#top" } },
          { type: "Posts", props: { id: "posts", style: {}, query: { ids: ["article-1"] } } },
        ],
      },
    },
    { type: "SitePart", props: { id: "footer-ref", style: {}, part: "footer" } },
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
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    values,
  };
}

function flywillDraft() {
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
          props: { id: "cta-heading", style: {}, text: "My edited subscription message" },
        },
      ],
    },
  };
  draft.pages[0].data = {
    root: { props: { title: "My publication", background: "#53A8ED" } },
    content: [
      { type: "SitePart", props: { id: "shared-header", style: {}, part: "header" } },
      {
        type: "Section",
        props: {
          id: "flywill-hero",
          style: { background: "#038CEE", gradientTo: "#B9DCF6", paddingTop: 123 },
          content: [{ type: "Text", props: { id: "intro", style: {}, text: "Keep my hero text" } }],
        },
      },
      cta,
      { type: "SitePart", props: { id: "shared-footer", style: {}, part: "footer" } },
    ],
  };
  draft.parts.header = {
    root: { props: { partOnly: true } },
    content: [
      {
        type: "Container",
        props: {
          id: "flywill-header",
          style: { background: "#E7F5FF", backgroundOpacity: 88, position: "sticky" },
          content: [
            {
              type: "Menu",
              props: { id: "my-menu", style: {}, items: [{ label: "My About", href: "/about" }] },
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
                    props: { id: "copyright", style: {}, text: "Keep my footer details" },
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
                  props: { id: "cta-heading", style: {}, text: "Default subscription message" },
                },
              ],
            },
          },
        ],
      },
    },
  ],
});

test("Flywill upgrade applies requested Home/header colours and moves edited CTA into one shared footer", () => {
  const original = flywillDraft();
  const before = structuredClone(original);
  const updated = migrateFlywillWorkspace(original, defaultFooter());
  assert.equal(updated.templateRevision, FLYWILL_LAYOUT_REVISION);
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

test("Flywill migration keeps custom page sections and does not reset edits on subsequent loads", () => {
  const draft = flywillDraft();
  const copy = clonePageData(draft.pages[0].data, "copy");
  draft.pages.push({ id: "copy", name: "Home copy", path: "/copy", data: copy });
  const custom = clonePageData(draft.pages[0].data, "custom");
  custom.content[2].props.content[0].props.text = "A different page-specific CTA";
  draft.pages.push({ id: "custom", name: "Custom", path: "/custom", data: custom });
  const updated = migrateFlywillWorkspace(draft, defaultFooter());
  assert.equal(updated.pages[1].data.content.length, 3);
  assert.equal(updated.pages[2].data.content.length, 4);
  updated.pages[0].data.content[1].props.style.background = "#ABCDEF";
  assert.equal(migrateFlywillWorkspace(updated, defaultFooter()), updated);
  assert.equal(
    migrateFlywillWorkspace(updated, defaultFooter()).pages[0].data.content[1].props.style
      .background,
    "#ABCDEF",
  );
  const future = { ...updated, templateRevision: FLYWILL_LAYOUT_REVISION + 1 };
  assert.equal(migrateFlywillWorkspace(future, defaultFooter()), future);
});

test("a saved Flywill migration retains the previous draft as backup and reloads without duplicate CTAs", () => {
  const draft = flywillDraft();
  const storage = memoryStorage();
  storage.setItem(WORKSPACE_KEY, JSON.stringify(draft));
  const repository = createWorkspaceRepository(storage);
  const loaded = repository.load().workspace;
  repository.save(migrateFlywillWorkspace(loaded, defaultFooter()));
  assert.deepEqual(JSON.parse(storage.getItem(`${WORKSPACE_KEY}:backup`)), draft);
  const restored = createWorkspaceRepository(storage).load().workspace;
  assert.equal(migrateFlywillWorkspace(restored, defaultFooter()), restored);
  assert.equal(
    restored.parts.footer.content[0].props.content.filter(
      (block) => block.props.id === "flywill-cta",
    ).length,
    1,
  );
});

test("the overlap revision upgrades saved Home spacing without reapplying earlier colours or footer changes", () => {
  const draft = migrateFlywillWorkspace(flywillDraft(), defaultFooter());
  draft.templateRevision = 1;
  const hero = draft.pages[0].data.content[1];
  hero.props.style = { ...hero.props.style, background: "#ABCDEF", paddingBottom: 140 };
  hero.props.content.push(
    {
      type: "Image",
      props: { id: "hero-cloud-left", style: { width: 345, bottom: "12%" }, src: "/cloud.png" },
    },
    {
      type: "Image",
      props: { id: "hero-paper-plane", style: { width: 315, bottom: "-3%" }, src: "/plane.png" },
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
          props: { id: "article-intro", style: {}, text: "Keep the article section" },
        },
      ],
    },
  });
  draft.parts.header.content[0].props.style.background = "#FEDCBA";
  const before = structuredClone(draft);
  const updated = migrateFlywillWorkspace(draft, defaultFooter());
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
  assert.equal(migrateFlywillWorkspace(updated, defaultFooter()), updated);
  assert.equal(panel.props.style.marginTop, -64);
});

test("footer overlap upgrades only Home placement and preserves the shared footer and later edits", () => {
  const draft = migrateFlywillWorkspace(flywillDraft(), defaultFooter());
  draft.templateRevision = 2;
  draft.pages[0].data.content.splice(2, 0, {
    type: "Section",
    props: { id: "flywill-white-panel", style: { radius: 22, zIndex: 2 }, content: [] },
  });
  draft.pages.push({ id: "about", name: "About", path: "/about", data: data() });
  const before = structuredClone(draft);
  const updated = migrateFlywillWorkspace(draft, defaultFooter());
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
  assert.equal(migrateFlywillWorkspace(updated, defaultFooter()), updated);
  assert.equal(footer.props.style.marginTop, -80);
  const separated = structuredClone(before);
  separated.pages[0].data.content.splice(3, 0, {
    type: "Section",
    props: { id: "custom-section", style: {}, content: [] },
  });
  const unchanged = migrateFlywillWorkspace(separated, defaultFooter());
  assert.deepEqual(
    unchanged.pages[0].data.content[4].props.style,
    before.pages[0].data.content[3].props.style,
  );
});

test("the footer gradient update preserves content and overlap, and runs only once", () => {
  const draft = migrateFlywillWorkspace(flywillDraft(), defaultFooter());
  draft.templateRevision = 3;
  draft.pages[0].data.content.splice(2, 0, {
    type: "Section",
    props: {
      id: "flywill-white-panel",
      style: { marginTop: -192, marginTopMobile: -72, radius: 22, zIndex: 2 },
      content: [],
    },
  });
  draft.pages[0].data.content[3].props.style = { marginTop: -192, marginTopMobile: -72, zIndex: 1 };
  const oldFooter = draft.parts.footer.content[0];
  oldFooter.props.style = {
    ...oldFooter.props.style,
    background: "#DDF0FF",
    gradientTo: "#53A8ED",
    gradientAngle: 90,
    backgroundOpacity: 62,
  };
  const before = structuredClone(draft);
  const updated = migrateFlywillWorkspace(draft, defaultFooter());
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
  assert.equal(migrateFlywillWorkspace(updated, defaultFooter()), updated);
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
    () => addPage(result, { id: "other", name: "Team", path: "/team", data: data() }),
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
    "hero:legacy": [{ type: "Text", props: { id: "legacy-text", style: {}, text: "Legacy slot" } }],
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
  const result = addPage(workspace(), { id: "about", name: "About", path: "/about", data: data() });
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
  const second = addPage(first, { id: "about", name: "About", path: "/about", data: data() });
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
