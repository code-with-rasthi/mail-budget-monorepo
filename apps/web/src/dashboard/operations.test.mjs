import test from "node:test";
import assert from "node:assert/strict";
import { previewSubscriberImport, sampleImport } from "./operations.ts";
import { selectEmailTemplate } from "./email-template-selection.ts";
import { createDashboardState } from "./data.ts";
import { presetCopyInput, presetReaderRules, readySegments } from "../components/dashboard/segment-presets.ts";
import { demoPreview, demoSave, demoList, registerDemoSegmentSizes, writeDemo } from "./segment-demo.ts";
import { exportDemoSegment } from "./segment-demo-transfers.ts";
import { notificationForPublication } from "./notifications.ts";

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

test("ready-to-use reader search, export, and an explicit saved copy keep the preset audience", (t) => {
  for (const key of ["localStorage", "sessionStorage"]) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    const storage = new Map();
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
  const publicationId = "preset-test";
  const secondary = "preset-test-secondary";
  registerDemoSegmentSizes([{ publicationId, count: 0 }, { publicationId: secondary, count: 240 }]);
  const engaged = readySegments.find(({ id }) => id === "most-engaged");
  const secondaryFirst = demoPreview(secondary, engaged.rules, { limit: 20 });
  const secondaryNext = demoPreview(secondary, engaged.rules, { after: secondaryFirst.next, limit: 20 });
  assert.equal(secondaryFirst.total, 240);
  assert.equal(secondaryNext.total, secondaryFirst.total);
  assert.ok(secondaryNext.sample.length > 0);
  const reader = (id, name, email, daysAgo) => ({
    id, name, email, status: "ACTIVE", tier: "FREE", source: "WEBSITE",
    subscribedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    clicks: null, opens: null, openSample: 0, lastActive: null, tags: [],
  });
  writeDemo(publicationId, {
    segments: [],
    audiences: {},
    readers: {
      a: reader("a", "Welcome % team", "first@example.test", 1),
      b: reader("b", null, "welcome%tag@example.test", 2),
      c: reader("c", "Welcome % past", "welcome%past@example.test", 40),
      d: reader("d", "Another new reader", "new@example.test", 3),
    },
  });
  const noActivity = demoPreview(publicationId, engaged.rules);
  assert.equal(engaged.requiresActivity, true);
  assert.equal(noActivity.measured, 0);
  assert.equal(noActivity.matches, 0);
  const preset = readySegments.find(({ id }) => id === "new-readers");
  const rules = presetReaderRules(preset.rules, " % ");
  const first = demoPreview(publicationId, rules, { limit: 1 });
  const second = demoPreview(publicationId, rules, { after: first.next, limit: 1 });
  assert.equal(first.matches, 2);
  assert.deepEqual([...first.sample, ...second.sample].map(({ id }) => id), ["a", "b"]);
  assert.equal(second.next, null);
  assert.deepEqual(presetReaderRules(preset.rules, "  "), preset.rules);
  assert.deepEqual(preset.rules.groups, []);

  const file = exportDemoSegment(publicationId, { segmentId: preset.id, format: "generic", audience: "records" });
  assert.equal(file.count, 3);
  assert.match(file.csv, /welcome%tag@example\.test/);
  assert.doesNotMatch(file.csv, /welcome%past@example\.test/);
  assert.deepEqual(demoList(publicationId), []);

  const copy = demoSave(publicationId, presetCopyInput(preset, "New reader campaign"));
  assert.equal(copy._count.members, 3);
  assert.deepEqual(copy.rules, preset.rules);
  assert.deepEqual(demoList(publicationId).map(({ id }) => id), [copy.id]);
});

test("a scoped segment notification is visible only in its originating publication", async () => {
  const original = "publication-a";
  const other = "publication-b";
  const presetPath = "/dashboard/subscribers/segments/presets/new-readers";
  const scoped = {
    message: "Your file is ready",
    detail: "4 readers were saved to new-readers.csv.",
    path: presetPath,
    publicationId: original,
  };
  const generic = { message: "Publication address copied." };

  assert.equal(notificationForPublication(scoped, original), scoped);
  assert.equal(notificationForPublication(scoped, other), null);
  assert.equal(notificationForPublication(generic, original), generic);
  assert.equal(notificationForPublication(generic, other), generic);

  let current = original;
  const duplicate = Promise.resolve("Copy of New readers").then((name) =>
    notificationForPublication({
      message: "Segment duplicated",
      detail: name + " is ready.",
      path: "/dashboard/subscribers/segments",
      publicationId: original,
    }, current),
  );
  const exported = Promise.resolve(scoped).then((notice) =>
    notificationForPublication(notice, current),
  );
  current = other;
  assert.deepEqual(await Promise.all([duplicate, exported]), [null, null]);
});
