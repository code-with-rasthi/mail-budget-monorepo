import test from "node:test";
import assert from "node:assert/strict";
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
        props: { id: "request-heading", style: {}, text: "Request a sponsorship", level: "h1" },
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
  const deleted = { ...result, pages: result.pages.filter((item) => item.id !== "sponsor") };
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
        { type: "Heading", props: { id: `title-${direction}`, text: "My service", style: {} } },
        { type: "Text", props: { id: `copy-${direction}`, text: "My own description", style: {} } },
      ],
    },
  });
  const process = (id, variant) => ({
    type: "ProcessSteps",
    props: {
      id,
      style: {},
      options: { ...defaultProcess, variant, showNumbers: true, lineColor: "#123456" },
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
  source.pages[0].data.zones = { "legacy:content": [process("zoned-process", "wave")] };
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
  source.pages.push({ id: "about", name: "Our story", path: "/our-story", data: normalized });
  source.pages.push({
    id: "custom",
    name: "My custom page",
    path: "/custom",
    data: {
      root: { props: { title: "My brand" } },
      content: [
        {
          type: "Text",
          props: { id: "custom-copy", text: "My Flywill notes stay as authored", style: {} },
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
  source.pages.push({ id: "about", name: "About", path: "/about", data: edited });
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
  const future = { ...updated, templateRevision: CLOUDLINE_LAYOUT_REVISION + 1 };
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
