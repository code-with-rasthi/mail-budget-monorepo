import test from "node:test";
import assert from "node:assert/strict";
import { siteForPage } from "./site-for-page.ts";

const block = (type, props = {}) => ({ type, props: { id: type, ...props } });
const section = (...content) => block("Section", { content });
const part = (name) => block("SitePart", { part: name });
const document = (content = [], props = {}) => ({ root: { props }, content });
const page = (id, path, data) => ({ id, path, data, title: id, type: "PAGE", seoTitle: null, seoDescription: null });

/** Any write to the site throws: it is cached and shared between requests. */
function freeze(value) {
  if (value && typeof value === "object") Object.values(Object.freeze(value)).forEach(freeze);
  return value;
}

const site = ({ header = document(), footer = document() } = {}) => freeze({
  publication: { id: "p", name: "Example", slug: "example", description: null },
  host: "example.test",
  redirectTo: null,
  website: {
    version: 1,
    onboarding: { pageId: "welcome", formBlockId: "welcome-form" },
    pages: [
      page("home", "/", document([block("Heading", { text: "Home copy" })])),
      page("contact", "/contact", document([block("Heading", { text: "Contact copy" })])),
      page("welcome", "/welcome", document()),
    ],
    parts: { header, footer, articleLayout: document([block("Heading", { text: "Layout copy" })]) },
    forms: { home: { a: "form-a" }, contact: { b: "form-b" } },
  },
  posts: [{ id: "post" }],
});

const sendsPosts = (data, parts) => siteForPage(site(parts), freeze(data)).posts.length > 0;

test("a page gets every page's name and path, but no page's content", () => {
  const full = site();
  const sent = siteForPage(full, full.website.pages[1].data, "/contact");
  assert.deepEqual(
    sent.website.pages.map(({ id, title, path }) => [id, title, path]),
    full.website.pages.map(({ id, title, path }) => [id, title, path]),
  );
  for (const text of ["Home copy", "Contact copy", "Layout copy"])
    assert.ok(!JSON.stringify(sent).includes(text), text);
});

test("a page gets its own forms and onboarding only", () => {
  const sent = (path) => siteForPage(site(), document(), path).website;
  assert.deepEqual(sent("/contact").forms, { contact: { b: "form-b" } });
  assert.equal(sent("/contact").onboarding, null);
  assert.equal(sent("/welcome").onboarding.formBlockId, "welcome-form");
  assert.equal(sent(undefined).forms, undefined);
});

test("the header keeps its sign-in pop-up and settings, without the My account page", () => {
  const signInModal = document([block("Heading", { text: "Sign in" })]);
  const header = document([block("Navigation")], { siteAppearance: { colors: [] }, signInModal, myAccount: document() });
  const sent = siteForPage(site({ header }), document(), "/").website.parts;
  assert.deepEqual(sent.header, document([block("Navigation")], { siteAppearance: { colors: [] }, signInModal }));
  const empty = siteForPage(site({ header: null, footer: null }), document(), "/").website.parts;
  assert.deepEqual(empty, { header: null, footer: null, articleLayout: null });
});

test("posts are sent when a block on the page lists them", () => {
  assert.ok(sendsPosts(document([block("Posts")])));
  assert.ok(sendsPosts(document([section(section(block("Posts", { query: { source: "related" } })))])));
  assert.ok(sendsPosts({ ...document(), zones: { "old:content": [block("Posts")] } }));
  assert.ok(sendsPosts(document([block("Carousel", { source: "posts" })])));
  assert.ok(sendsPosts(document([block("Carousel", { source: "custom", content: [block("Posts")] })])));
  assert.ok(!sendsPosts(document([section(block("Heading"))])));
  assert.ok(!sendsPosts(document([block("Carousel", { source: "videos" }), block("Carousel", { source: "custom", content: [] })])));
});

test("posts in the header, footer or sign-in pop-up are sent when they can show", () => {
  const listing = document([section(block("Posts"))]);
  for (const name of ["header", "footer"]) {
    assert.ok(sendsPosts(document([part(name)]), { [name]: listing }), name);
    assert.ok(sendsPosts(document([section(part(name))]), { [name]: listing }), `nested ${name}`);
    assert.ok(!sendsPosts(document([part(name)])), `${name} without posts`);
    assert.ok(!sendsPosts(document(), { [name]: listing }), `hidden ${name}`);
  }
  assert.ok(sendsPosts(document(), { header: document([], { signInModal: listing }) }));
});
