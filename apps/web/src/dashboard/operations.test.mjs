import test from "node:test";
import assert from "node:assert/strict";
import { previewSubscriberImport, sampleImport } from "./operations.ts";
import { selectEmailTemplate } from "./email-template-selection.ts";
import { createDashboardState } from "./data.ts";

test("subscriber imports normalize addresses and reject existing and within-file duplicates", () => {
  const existing = [{ email: " OlIvIa.RhYe@example.com " }];
  const input = [
    { name: " Maya ", email: " MAYA@EXAMPLE.COM " },
    { name: "Maya copy", email: "maya@example.com" },
    { name: "Olivia", email: "olivia.rhye@example.com" },
  ];
  const snapshot = structuredClone({ existing, input });
  const rows = previewSubscriberImport(input, existing);
  assert.deepEqual(
    rows.map((row) => row.result),
    ["Ready", "Duplicate", "Duplicate"],
  );
  assert.equal(rows[0].email, "maya@example.com");
  assert.equal(rows[0].name, "Maya");
  assert.deepEqual({ existing, input }, snapshot);
});
test("invalid names and addresses are skipped without reserving a valid address", () => {
  const rows = previewSubscriberImport(
    [
      { name: " ", email: "new@example.com" },
      { name: "New Reader", email: "new@example.com" },
      { name: "Invalid", email: "broken" },
    ],
    [],
  );
  assert.deepEqual(
    rows.map((row) => row.result),
    ["Invalid", "Ready", "Invalid"],
  );
});
test("import duplicate checks are scoped to the supplied publication audience", () => {
  const state = createDashboardState();
  const scoped = state.subscribers.filter((s) => s.publicationId === state.selectedId);
  assert.equal(
    previewSubscriberImport(sampleImport, scoped).filter((r) => r.result === "Ready").length,
    3,
  );
  const isolated = previewSubscriberImport(
    [{ name: "Only elsewhere", email: "elsewhere@example.com" }],
    scoped,
  );
  assert.equal(isolated[0].result, "Ready");
});
test("fixtures have unique IDs and valid publication/template relationships", () => {
  const state = createDashboardState();
  for (const collection of [
    state.publications,
    state.posts,
    state.subscribers,
    state.assets,
    state.templates,
    state.domains,
    state.members,
  ])
    assert.equal(new Set(collection.map((item) => item.id)).size, collection.length);
  for (const item of [
    ...state.posts,
    ...state.subscribers,
    ...state.assets,
    ...state.domains,
    ...state.members,
  ])
    assert.ok(state.publications.some((p) => p.id === item.publicationId));
  for (const pub of state.publications) {
    for (const id of [state.selectedWeb[pub.id], state.selectedEmail[pub.id]])
      assert.ok(
        state.templates.some(
          (t) => t.id === id && (t.publicationId === null || t.publicationId === pub.id),
        ),
      );
    assert.equal(
      state.members.filter((m) => m.publicationId === pub.id && m.role === "Owner").length,
      1,
    );
  }
  assert.equal(state.subscribers.filter((s) => s.publicationId === state.selectedId).length, 12480);
  assert.equal(state.subscribers.filter((s) => s.publicationId === "studio-notes").length, 240);
  assert.ok(state.subscribers.every((s) => s.joined <= "2026-12-09"));
});

test("a signed-in account's publications get the sample workspace under their own ids", () => {
  const base = createDashboardState().publications[0];
  const seeds = ["pub-a", "pub-b"].map((id, i) => ({
    publication: { ...base, id, name: "Pub " + id, slug: id },
    size: i === 0 ? "full" : "small",
    owner: { name: "Writer", email: "writer@example.com", role: "Owner" },
  }));
  const state = createDashboardState(seeds);
  assert.equal(state.selectedId, "pub-a");
  assert.deepEqual(
    state.publications.map((p) => p.id),
    ["pub-a", "pub-b"],
  );
  assert.deepEqual(state.posts, []);
  const ids = new Set(["pub-a", "pub-b"]);
  for (const list of [state.posts, state.subscribers, state.assets, state.domains, state.members])
    for (const item of list) assert.ok(ids.has(item.publicationId), "no demo ids left behind");
  assert.equal(state.subscribers.filter((s) => s.publicationId === "pub-a").length, 12480);
  assert.equal(state.subscribers.filter((s) => s.publicationId === "pub-b").length, 240);
  assert.deepEqual(
    state.templates.filter((template) => template.kind !== "Newsletter").map((template) => template.id),
    ["cloudline", "logoipsum", "aera", "forma"],
  );
  assert.ok(state.websites["pub-b"] && state.selectedWeb["pub-b"]);
  assert.ok(state.templates.every((t) => t.publicationId === null || ids.has(t.publicationId)));
});

test("publication addresses are made from names the way the API accepts them", async () => {
  const { slugify } = await import("../lib/publication.ts");
  assert.equal(slugify("Café Weekly!"), "cafe-weekly");
  assert.equal(slugify("  The -- Big   Story  "), "the-big-story");
  assert.equal(slugify("x".repeat(39) + " tail").length <= 40, true);
  assert.match(slugify("a".repeat(39) + " b"), /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test("website menus are found in header and footer documents and edited without touching the rest", async () => {
  const { findMenus, setMenuItems, linkDestination, menuTitle, normalizeHref } =
    await import("./site-docs.ts");
  const doc = {
    root: { props: { title: "Global footer" } },
    content: [
      {
        type: "Section",
        props: {
          name: "Footer",
          content: [
            {
              type: "Menu",
              props: {
                name: "EXPLORE links",
                items: [{ label: "Latest", href: "#latest", pageId: "c-home" }],
              },
            },
            { type: "Text", props: { text: "hi" } },
            {
              type: "Menu",
              props: {
                name: "COMPANY links",
                items: [{ label: "About", href: "", pageId: "c-about" }],
              },
            },
          ],
        },
      },
    ],
  };
  const menus = findMenus(doc);
  assert.deepEqual(
    menus.map((m) => [m.index, menuTitle(m.name), m.items.length]),
    [
      [0, "Explore", 1],
      [1, "Company", 1],
    ],
  );
  const paths = { "c-home": "/", "c-about": "/about" };
  assert.equal(linkDestination(menus[0].items[0], paths), "/#latest");
  assert.equal(linkDestination(menus[1].items[0], paths), "/about");
  assert.equal(linkDestination({ label: "X", href: "https://x.test" }, paths), "https://x.test");

  const next = setMenuItems(doc, 1, [{ label: "Team", href: "/team" }]);
  assert.deepEqual(findMenus(next)[1].items, [{ label: "Team", href: "/team" }]);
  assert.equal(findMenus(doc)[1].items[0].label, "About", "original document unchanged");
  assert.equal(next.content[0].props.content[1].props.text, "hi");

  assert.equal(normalizeHref("about"), "/about");
  assert.equal(normalizeHref(" https://x.test "), "https://x.test");
  assert.equal(normalizeHref("#top"), "#top");
});

test("email settings and new posts use the saved design, website companion, then Aera", () => {
  const aera = { id: "a", catalogKey: "aera-newsletter" };
  const logo = { id: "l", catalogKey: "logoipsum-newsletter" };
  const mine = { id: "m", catalogKey: null };
  const choices = [logo, aera, mine];
  assert.equal(selectEmailTemplate(choices, "m", "logoipsum").selected, mine);
  assert.equal(selectEmailTemplate(choices, null, "logoipsum").selected, logo);
  assert.equal(selectEmailTemplate(choices, "retired", "logoipsum").selected, logo);
  assert.equal(selectEmailTemplate(choices, null).selected, aera);
  assert.equal(selectEmailTemplate([mine], null).selected, mine);
  assert.equal(selectEmailTemplate([], null).selected, undefined);
});
