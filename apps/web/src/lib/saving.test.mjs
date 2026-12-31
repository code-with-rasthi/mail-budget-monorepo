// How the website and post editors save through the API when a change is refused, the connection
// drops, or an answer gets lost. The real save code runs here, against a small API in memory.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const js = (code) => "data:text/javascript," + encodeURIComponent(code);
register(js(`
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
const src = ${JSON.stringify(new URL("../", import.meta.url).href)};
// The save modules only need React to hand over their state.
const react = ${JSON.stringify(js("export const useEffect = () => {}; export const useSyncExternalStore = (_, read) => read();"))};
export const resolve = (name, context, next) => {
  if (name === "react" && /store\\.ts\\?page=/.test(context.parentURL)) return { url: react, shortCircuit: true };
  const at = name.startsWith("@/") ? new URL(name.slice(2), src) : name.startsWith(".") ? new URL(name, context.parentURL) : null;
  const url = at && ["", ".ts", "/index.ts"].map((end) => at.href + end).find((href) => /\\.\\w+$/.test(href) && existsSync(fileURLToPath(href)));
  return next(url || name, context);
};
export const load = async (url, context, next) => url === src + "lib/api.ts"
  ? { format: "module", source: stripTypeScriptTypes(await readFile(new URL(url), "utf8"), { mode: "transform" }), shortCircuit: true }
  : next(url, context);
`));

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PUB = uuid(1);
const POST = uuid(2);
const TEMPLATE = uuid(3);
const copy = (value) => JSON.parse(JSON.stringify(value));
const doc = (text) => ({ root: { props: { title: text } }, content: [] });
const text = (html) => ({ root: { props: {} }, content: [{ type: "BodyText", props: { id: "t", html } }] });

/** What the API holds, and what goes wrong with the requests a test names. */
function fakeApi() {
  const page = (n, title, path) => ({ id: uuid(n), type: path === "/" ? "HOME" : "CUSTOM", title, path, version: 1, data: doc(title), seoTitle: null, seoDescription: null });
  const db = {
    pages: [page(10, "Home", "/"), page(11, "About", "/about"), page(12, "Pricing", "/pricing"), page(13, "Team", "/team")],
    parts: Object.fromEntries(["header", "footer", "article-layout"].map((part) => [part, { version: 1, data: doc(part) }])),
    posts: [{
      id: POST, version: 1, status: "DRAFT", title: "Hello", slug: "hello", excerpt: "", coverUrl: null, body: text("First"),
      emailSubject: "", emailPreheader: "", emailLayout: null, featured: false, readingMinutes: 1, sendEmail: true, audience: "EVERYONE",
      publishOnWeb: true, reviewRequestedAt: null, publishedAt: null, updatedAt: "2026-01-01T00:00:00Z", byline: "", authorIds: [], authors: [],
      categories: [], published: null, email: null,
    }],
    templates: [{ id: TEMPLATE, name: "Weekly", description: null, revision: 1, version: 1, hasUnsavedChanges: false, updatedAt: "", saved: { name: "Weekly", body: text("Old"), email: doc("e") }, draft: null }],
  };
  const requests = [];
  const faults = [];
  let nextId = 100;
  const refuse = (status, code, message, current) => ({ status, body: { code, message, ...(current && { details: { current: copy(current) } }) } });
  const ok = (body, status = 200) => ({ status, body: copy(body) });
  const stale = (current) => refuse(409, "version_conflict", "Someone else saved this since you opened it.", current);
  function answer(method, path, body) {
    const [area, id, action] = path.slice(`/publications/${PUB}`.length + 1).split("/");
    if (!area) return ok({ id: PUB, name: "Test", slug: "test", logoUrl: null, mailingAddress: null, timezone: "UTC",
      permissions: ["posts.publish", "templates.edit", "website.edit", "publication.update"] });
    if (area === "authors" || area === "categories") return ok({ items: [] });
    if (area === "website") {
      if (!id) return ok({ id: uuid(9), revision: 1, published: null, template: null, pages: db.pages });
      if (id === "parts") {
        const part = db.parts[action];
        if (method === "GET") return ok(part);
        if (part.version !== body.version) return stale(part);
        return ok(Object.assign(part, { data: copy(body.data), version: part.version + 1 }));
      }
      if (action === "order") {
        if (body.pageIds.length !== db.pages.length || !body.pageIds.every((item) => db.pages.some((p) => p.id === item)))
          return refuse(400, "invalid_order", "List every page exactly once");
        db.pages.sort((a, b) => body.pageIds.indexOf(a.id) - body.pageIds.indexOf(b.id));
        return ok({});
      }
      if (method === "POST") {
        if (db.pages.some((p) => p.path === body.path)) return refuse(409, "path_taken", "A page already uses this URL");
        const created = { ...page(nextId++, body.title.trim(), body.path), data: copy(body.data) };
        db.pages.push(created);
        return ok(created, 201);
      }
      const saved = db.pages.find((p) => p.id === action);
      if (!saved) return refuse(404, "page_not_found", "This page doesn't exist");
      if (method === "GET") return ok(saved);
      if (method === "DELETE") return db.pages.splice(db.pages.indexOf(saved), 1), { status: 204 };
      const { version, ...changes } = body;
      if (saved.version !== version) return stale(saved);
      return ok(Object.assign(saved, copy(changes), { version: version + 1 }));
    }
    const list = db[area];
    if (!id && method === "GET") return ok({ items: list });
    if (!id) {
      const { name, body: content, email, ...fields } = body;
      const created = area === "posts" ? { ...copy(db.posts[0]), slug: "new", ...fields, body: content, id: uuid(nextId++), version: 1 }
        : { ...copy(db.templates[0]), id: uuid(nextId++), name, revision: 1, saved: { name, body: content, email }, draft: null };
      list.push(created);
      return ok(created, 201);
    }
    const saved = list.find((item) => item.id === id);
    if (method === "GET") return ok(saved);
    if (area === "posts") {
      const { version, ...changes } = body;
      if (saved.version !== version) return stale(saved);
      return ok(Object.assign(saved, copy(changes), { title: (changes.title ?? saved.title).trim(), version: version + 1 }));
    }
    const { revision, ...design } = body;
    if (saved.revision !== revision) return stale(saved);
    if (action === "save") {
      if (saved.draft) Object.assign(saved, { saved: saved.draft, draft: null, revision: revision + 1 });
    } else Object.assign(saved, { draft: method === "DELETE" ? null : copy(design), revision: revision + 1 });
    return ok(saved);
  }
  globalThis.fetch = async (url, { method = "GET", body } = {}) => {
    const path = new URL(url).pathname.replace(/^\/v1/, "");
    const request = { method, path, body: body && JSON.parse(body) };
    if (method !== "GET") requests.push(request);
    const fault = faults.find((item) => item.when(request));
    if (fault && --fault.times < 1) faults.splice(faults.indexOf(fault), 1);
    if (fault?.how === "offline") throw new TypeError("Failed to fetch");
    const result = fault?.how === "refused" ? refuse(400, "validation_failed", "Use an http(s) link") : answer(method, path, request.body);
    if (fault?.how === "answer lost") throw new TypeError("Failed to fetch");
    return new Response(result.body ? JSON.stringify(result.body) : null, { status: result.status });
  };
  const fail = (how, method, end, times = 1) => {
    const fault = { how, times, when: (request) => request.method === method && request.path.endsWith(end) };
    faults.push(fault);
    return () => faults.splice(faults.indexOf(fault), 1);
  };
  return { db, requests, fail, page: (n) => db.pages.find((p) => p.id === uuid(n)) };
}

let opened = 0;
async function openPage(pathname, search, module) {
  const events = new EventTarget();
  const went = [];
  const page = {
    location: { pathname, search, assign: (href) => went.push(href), replace: (href) => went.push(href), reload: () => went.push("reload") },
    history: { replaceState() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  globalThis.window = page;
  globalThis.localStorage = page.localStorage;
  globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
  const store = await import(module + "?page=" + ++opened);
  /** Whether the browser would ask before leaving. */
  const asksBeforeLeaving = () => !events.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  return { store, went, events, asksBeforeLeaving };
}
const until = async (check) => {
  for (let n = 0; n < 200; n++) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail("The editor didn't get there");
};

/** Gives a request that was just sent the time to be answered. */
const answered = async () => {
  for (let n = 0; n < 20; n++) await new Promise((resolve) => setImmediate(resolve));
};

async function openWebsite() {
  const server = fakeApi();
  const { store } = await openPage("/editor", "?publication=" + PUB, "../components/editor/workspace-store.ts");
  const read = () => store.useWorkspace({ publicationId: PUB });
  read();
  await until(() => read().workspace);
  const editPage = (n, changes) => store.changeWorkspace((workspace) => ({
    ...workspace, pages: workspace.pages.map((page) => (page.id === uuid(n) ? { ...page, ...changes } : page)),
  }));
  /** Saves now, the way the Retry button and publishing do. */
  const save = () => store.prepareRemotePublish().then(() => undefined, (error) => error.message);
  return { ...server, store, read, editPage, save };
}

async function openContent(target) {
  const server = fakeApi();
  const page = await openPage("/content", `?publication=${PUB}&${target}`, "../content/store.ts");
  const read = () => page.store.useContentLibrary();
  read();
  await until(() => !read().blocked);
  const editPost = (changes) => page.store.changeContent((library) => ({
    ...library, records: library.records.map((record) => ({ ...record, draft: { ...record.draft, ...changes } })),
  }));
  const editTemplate = (changes) => page.store.changeContent((library) => ({
    ...library, templates: library.templates.map((template) => ({ ...template, ...changes })),
  }));
  return { ...server, ...page, read, editPost, editTemplate, save: page.store.flushRemotePost, post: server.db.posts[0], template: server.db.templates[0] };
}

test("website: one refused page doesn't stop the other changes, and the message names it", async () => {
  const site = await openWebsite();
  site.fail("refused", "PATCH", uuid(12));
  site.editPage(11, { data: doc("New about") });
  site.editPage(12, { data: doc("New pricing") });
  site.editPage(13, { data: doc("New team") });
  const problem = await site.save();
  assert.equal(site.page(11).data.root.props.title, "New about");
  assert.equal(site.page(13).data.root.props.title, "New team");
  assert.equal(site.page(12).data.root.props.title, "Pricing");
  assert.match(problem, /“Pricing”.*Use an http/);
  assert.equal(site.read().status, "Not saved");

  site.requests.length = 0;
  assert.equal(await site.save(), undefined);
  assert.deepEqual(site.requests.map(({ path }) => path.slice(-36)), [uuid(12)], "only the refused page is sent again");
  assert.equal(site.read().status, "All changes saved");
});

test("website: the page order waits for new pages that couldn't be created", async () => {
  const site = await openWebsite();
  site.fail("refused", "POST", "/pages");
  site.store.changeWorkspace((workspace) => ({
    ...workspace,
    pages: [workspace.pages[0], { id: "local-1", name: "Events", path: "/events", data: doc("Events") }, ...workspace.pages.slice(1)],
    parts: { ...workspace.parts, footer: doc("New footer") },
  }));
  assert.match(await site.save(), /“Events”/);
  assert.equal(site.db.parts.footer.data.root.props.title, "New footer");
  assert.equal(site.requests.some(({ path }) => path.endsWith("/order")), false);

  assert.equal(await site.save(), undefined);
  assert.deepEqual(site.db.pages.map(({ title }) => title), ["Home", "Events", "About", "Pricing", "Team"]);
});

test("website: a save whose answer got lost is not someone else's change", async () => {
  const site = await openWebsite();
  site.fail("answer lost", "PATCH", uuid(11));
  site.editPage(11, { data: doc("New about") });
  assert.match(await site.save(), /couldn’t reach/);
  site.editPage(11, { name: "About us" });
  site.fail("answer lost", "PUT", "/parts/header");
  site.store.changeWorkspace((workspace) => ({ ...workspace, parts: { ...workspace.parts, header: doc("New header") } }));
  assert.match(await site.save(), /couldn’t reach/);
  assert.equal(await site.save(), undefined);
  assert.deepEqual([site.page(11).title, site.page(11).data.root.props.title], ["About us", "New about"]);
  assert.equal(site.db.parts.header.data.root.props.title, "New header");
});

test("website: a renamed page whose answer got lost is not someone else's change", async () => {
  const site = await openWebsite();
  site.fail("answer lost", "PATCH", uuid(11));
  site.editPage(11, { name: "About us " });
  assert.match(await site.save(), /couldn’t reach/);
  site.page(11).title = "About us"; // the API trims names
  assert.equal(await site.save(), undefined);
  assert.equal(site.page(11).version, 2, "nothing is sent twice");
});

test("website: a new or deleted page whose answer got lost isn't added or deleted twice", async () => {
  const site = await openWebsite();
  site.fail("answer lost", "POST", "/pages");
  site.store.changeWorkspace((workspace) => ({
    ...workspace, pages: [...workspace.pages, { id: "local-1", name: "Events", path: "/events", data: doc("Events") }],
  }));
  assert.match(await site.save(), /couldn’t reach/);
  site.store.changeWorkspace((workspace) => ({
    ...workspace, pages: workspace.pages.map((page) => (page.id === "local-1" ? { ...page, path: "/meetups" } : page)),
  }));
  assert.equal(await site.save(), undefined);
  assert.deepEqual(site.db.pages.slice(4).map(({ title, path }) => [title, path]), [["Events", "/meetups"]]);

  site.fail("answer lost", "DELETE", uuid(13));
  site.store.changeWorkspace((workspace) => ({ ...workspace, pages: workspace.pages.filter((page) => page.id !== uuid(13)) }));
  assert.match(await site.save(), /couldn’t reach/);
  assert.equal(await site.save(), undefined);
  assert.equal(site.page(13), undefined);
});

test("website: a real conflict overwrites nothing and still saves the other pages", async () => {
  const site = await openWebsite();
  Object.assign(site.page(11), { data: doc("Theirs"), version: 2 });
  site.editPage(11, { data: doc("Mine") });
  site.editPage(13, { data: doc("New team") });
  assert.match(await site.save(), /Someone else changed “About”/);
  assert.equal(site.page(11).data.root.props.title, "Theirs");
  assert.equal(site.page(13).data.root.props.title, "New team");

  // The same new name, but their text changed too.
  Object.assign(site.page(12), { title: "Plans", data: doc("Theirs"), version: 2 });
  site.editPage(12, { name: "Plans" });
  assert.match(await site.save(), /Also not saved: “Plans”/);
  site.editPage(12, { data: doc("Mine") });
  await site.save();
  assert.equal(site.page(12).data.root.props.title, "Theirs");
});

test("post: the editor knows when the latest text isn't saved, and the browser asks before leaving", async () => {
  const editor = await openContent("post=" + POST);
  assert.equal(await editor.save(), true, "nothing to save");
  assert.equal(editor.asksBeforeLeaving(), false);
  const online = editor.fail("offline", "PATCH", POST, Infinity);
  editor.editPost({ body: text("Second") });
  assert.equal(await editor.save(), false);
  assert.equal(editor.asksBeforeLeaving(), true);
  online();
  assert.equal(await editor.save(), true);
  assert.equal(editor.asksBeforeLeaving(), false);
  assert.deepEqual(editor.post.body, text("Second"));
});

test("post: leaving without saving doesn't ask twice", async () => {
  const editor = await openContent("post=" + POST);
  editor.fail("offline", "PATCH", POST, Infinity);
  editor.editPost({ title: "Second" });
  assert.equal(await editor.save(), false);
  editor.store.leaveWithoutSaving("/dashboard/posts");
  assert.deepEqual(editor.went, ["/dashboard/posts"]);
  assert.equal(editor.asksBeforeLeaving(), false);
});

test("post: saving is tried again by itself after a connection problem, but not after a refusal", async (t) => {
  const editor = await openContent("post=" + POST);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  editor.fail("offline", "PATCH", POST, 2);
  editor.editPost({ title: "Second" });
  assert.equal(await editor.save(), false);
  t.mock.timers.tick(2_000);
  await until(() => editor.requests.length === 2);
  await answered();
  assert.equal(editor.read().status, "Not saved");
  t.mock.timers.tick(5_000);
  await until(() => editor.read().status === "All changes saved");
  assert.equal(editor.post.title, "Second");

  editor.fail("offline", "PATCH", POST);
  editor.editPost({ title: "Third" });
  assert.equal(await editor.save(), false);
  editor.events.dispatchEvent(new Event("online"));
  await until(() => editor.post.title === "Third");

  editor.fail("refused", "PATCH", POST);
  editor.editPost({ title: "Fourth" });
  assert.equal(await editor.save(), false);
  const sent = editor.requests.length;
  t.mock.timers.tick(120_000);
  await answered();
  assert.equal(editor.requests.length, sent);
});

test("post: a save whose answer got lost doesn't lock the editor, even with newer text", async () => {
  const editor = await openContent("post=" + POST);
  editor.fail("answer lost", "PATCH", POST);
  editor.editPost({ title: "Second ", body: text("Second") });
  assert.equal(await editor.save(), false);
  editor.editPost({ body: text("Third") });
  assert.equal(await editor.save(), true);
  assert.equal(editor.read().writable, true);
  assert.deepEqual([editor.post.title, editor.post.body], ["Second", text("Third")]);
});

test("post: a real conflict stops, and the writer can keep their version as a copy", async () => {
  const editor = await openContent("post=" + POST);
  Object.assign(editor.post, { body: text("Theirs"), version: 2 });
  editor.editPost({ body: text("Mine"), excerpt: "My summary" });
  assert.equal(await editor.save(), false);
  const { writable, error, conflict } = editor.read();
  assert.deepEqual([writable, conflict], [false, true]);
  assert.match(error, /Someone else saved this post/);
  assert.deepEqual(editor.post.body, text("Theirs"));

  const kept = await editor.store.saveConflictCopy();
  assert.equal(kept.kind, "post");
  const saved = editor.db.posts.find(({ id }) => id === kept.id);
  assert.deepEqual([saved.title, saved.excerpt, saved.body], ["Hello (copy)", "My summary", text("Mine")]);
  assert.notEqual(saved.slug, "hello");
  assert.deepEqual(editor.post.body, text("Theirs"));
  assert.equal(editor.asksBeforeLeaving(), false);
});

test("template: draft saved, final save failed, trying again works", async () => {
  const editor = await openContent("template=" + TEMPLATE);
  editor.fail("offline", "POST", "/save");
  editor.editTemplate({ body: text("New"), draft: undefined });
  assert.equal(await editor.save(), false);
  assert.equal(await editor.save(), true);
  assert.equal(editor.read().writable, true);
  assert.deepEqual([editor.template.saved.body, editor.template.draft], [text("New"), null]);
});

test("template: a draft or final save whose answer got lost doesn't lock the editor", async () => {
  const editor = await openContent("template=" + TEMPLATE);
  const design = { name: "Weekly", email: doc("e") };
  editor.fail("answer lost", "PUT", "/draft");
  editor.editTemplate({ draft: { ...design, body: text("Second") } });
  assert.equal(await editor.save(), false);
  editor.editTemplate({ draft: { ...design, body: text("Third") } });
  assert.equal(await editor.save(), true);
  assert.deepEqual(editor.template.draft.body, text("Third"));

  editor.fail("answer lost", "POST", "/save");
  editor.editTemplate({ body: text("Third"), draft: undefined });
  assert.equal(await editor.save(), false);
  editor.editTemplate({ draft: { ...design, body: text("Fourth") } });
  assert.equal(await editor.save(), true);
  assert.deepEqual([editor.template.saved.body, editor.template.draft.body], [text("Third"), text("Fourth")]);
});

test("template: a real conflict still stops, and the writer can keep their version", async () => {
  const editor = await openContent("template=" + TEMPLATE);
  Object.assign(editor.template, { saved: { ...editor.template.saved, body: text("Theirs") }, revision: 3 });
  editor.editTemplate({ draft: { name: "Weekly", body: text("Mine"), email: doc("e") } });
  assert.equal(await editor.save(), false);
  assert.equal(editor.read().writable, false);
  assert.match(editor.read().error, /Someone else saved this template/);
  assert.deepEqual([editor.template.saved.body, editor.template.draft], [text("Theirs"), null]);

  const kept = await editor.store.saveConflictCopy();
  assert.equal(kept.kind, "template");
  const saved = editor.db.templates.find(({ id }) => id === kept.id);
  assert.deepEqual([saved.name, saved.saved.body], ["Weekly (copy)", text("Mine")]);
});
