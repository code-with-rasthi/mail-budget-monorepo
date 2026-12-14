import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as readLogoipsumAsset } from "node:fs";
import { logoipsumTemplate } from "../../puck/website/templates/logoipsum/template.ts";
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
} from "../../puck/website/templates/template-model.ts";
import {
  createWebsiteCopiesRepository,
  saveWebsiteSwitch,
  WEBSITE_COPIES_KEY,
} from "./website-copies.ts";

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
import {
  canvasInsertionIndex,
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
    Carousel: { fields: { content: { type: "slot", allow: ["Slide"] } } },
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
  assert.equal(planLayerDrop(data, dragConfig, "one", "carousel:content", 0), null);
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
  assert.equal(master.pages.length, 1);
  assert.equal(master.pages[0].path, "/");
  assert.equal(master.pages[0].data.content[0].props.part, "header");
  assert.equal(master.pages[0].data.content.at(-1).props.part, "footer");
  assert.ok(master.layouts.some((item) => item.id === "blank"));
  assert.ok(master.sections.some((item) => item.id === "hero"));
  assert.equal(JSON.stringify(master).includes("cloudline"), false);
  for (const document of [
    master.pages[0].data,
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
  first.parts.header.content[0].props.style.paddingLeft = 72;
  first.parts.footer.content[0].props.style.background = "#123456";
  assert.equal(second.parts.header.content[0].props.style.paddingLeft, 40);
  assert.equal(master.parts.footer.content[0].props.style.background, "#351211");
  assert.deepEqual(logoipsumTemplate, before);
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
      assert.ok(content.readUInt32BE(16) > 100 && content.readUInt32BE(20) > 100);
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
  assert.equal(loaded.templateVersion, 1);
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
