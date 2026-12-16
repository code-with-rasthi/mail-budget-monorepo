import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { postChanges, remotePostTarget, templateOps, toArticle } from "./remote-post.ts";
import { createDemoArticleDataset, DEMO_PUBLICATION_ID, isDemoArticle } from "./demo/articles.ts";
import { articlesForSource } from "../puck/website/article-source.ts";
import { cloudlinePreviewLibrary, localDraftLibrary, newArticleRecord } from "./fixtures.ts";
import { queryArticles } from "../puck/website/queries.ts";
import { upgradeContentBranding } from "../puck/website/templates/cloudline/branding.ts";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter.ts";
import { logoipsumSampleIssue } from "../puck/website/templates/logoipsum/article-preview.ts";

test("Cloudline content migration preserves author references and custom content while moving bundled assets", () => {
  const source = upgradeAuthors(library());
  source.records[0].draft.excerpt = "A sample story for the Flywill newsletter and website.";
  source.records[0].draft.image = "/templates/flywill/articles/post-placeholder.svg";
  source.records[0].draft.body.content[0].props.html = "<p>My publication's own words.</p>";
  const original = structuredClone(source);
  const migrated = upgradeContentBranding(source);
  assert.deepEqual(source, original);
  assert.equal(
    migrated.records[0].draft.excerpt,
    "A sample story for your publication’s newsletter and website.",
  );
  assert.equal(
    migrated.records[0].draft.image,
    "/templates/cloudline/articles/post-placeholder.svg",
  );
  assert.deepEqual(migrated.records[0].draft.body, original.records[0].draft.body);
  assert.deepEqual(migrated.authors, original.authors);
  assert.deepEqual(migrated.records[0].draft.authorIds, original.records[0].draft.authorIds);
  assert.equal(migrated.records[0].draft.publicationId, "flywill");
  assert.equal(upgradeContentBranding(migrated), migrated);
  assert.ok(validLibrary(migrated));
});
import {
  authorImageUrl,
  authorNames,
  resolveAuthors,
  saveAuthorProfile,
  selectArticleAuthors,
  upgradeAuthors,
  withArticleAuthors,
} from "./authors.ts";
import { articleShareLinks } from "./article-links.ts";
import { upgradeArticleLayout } from "./article-layout.ts";
import { defaultBodyStyle, CONTENT_KEY } from "./model.ts";

test("shared demo articles provide complete, varied and template-independent content", () => {
  const dataset = createDemoArticleDataset();
  assert.equal(dataset.publicationId, DEMO_PUBLICATION_ID);
  assert.equal(dataset.articles.length, 20);
  assert.equal(dataset.authors.length, 4);
  assert.equal(dataset.categories.length, 6);
  assert.equal(dataset.tags.length, 8);
  assert.equal(new Set(dataset.articles.map((post) => post.id)).size, 20);
  assert.equal(new Set(dataset.articles.map((post) => post.slug)).size, 20);
  assert.equal(new Set(dataset.articles.map((post) => post.excerpt)).size, 20);
  assert.equal(new Set(dataset.articles.map((post) => post.imageWidth / post.imageHeight)).size, 4);
  assert.ok(dataset.articles.some((post) => post.authors.length > 1));
  assert.ok(dataset.articles.some((post) => post.categories.length > 1));
  assert.ok(dataset.articles.some((post) => post.title.length > 100));
  assert.ok(dataset.articles.some((post) => post.title.length < 20));
  assert.equal(dataset.articles.filter((post) => post.status === "draft").length, 2);
  for (const post of dataset.articles) {
    assert.ok(isDemoArticle(post));
    assert.equal(post.publicationId, DEMO_PUBLICATION_ID);
    for (const field of [
      "title",
      "subtitle",
      "excerpt",
      "emailSubject",
      "emailPreheader",
      "imageAlt",
    ])
      assert.ok(post[field].trim());
    assert.ok(Number.isFinite(Date.parse(post.publishedAt)));
    assert.ok(Date.parse(post.updatedAt) >= Date.parse(post.publishedAt));
    assert.ok(post.readingMinutes > 0);
    assert.equal(post.category, post.categories[0].name);
    assert.ok(post.tags.every((tag) => dataset.tags.some((item) => item.id === tag.id)));
    assert.ok(
      post.categories.every((category) =>
        dataset.categories.some((item) => item.id === category.id),
      ),
    );
    assert.deepEqual(
      post.authorIds,
      post.authors.map((author) => author.id),
    );
    assert.ok(
      post.authors.every(
        (author) => author.avatarUrl && author.bio && author.publicationId === DEMO_PUBLICATION_ID,
      ),
    );
    assert.ok(validBody(post.body));
    assert.equal(renderBody(post.body, "web").issues.length, 0);
    assert.match(post.image, /^\/demo-content\/articles\//);
    assert.match(post.href, /^#demo-shared-demo-/);
  }
  assert.doesNotMatch(JSON.stringify(dataset), /cloudline|flywill/i);
  assert.equal(isDemoArticle(article()), false);
});

test("demo datasets and nested metadata detach between templates and publication scopes", () => {
  const one = createDemoArticleDataset("publication-one");
  const before = structuredClone(one);
  const two = createDemoArticleDataset("publication-two");
  two.articles[0].title = "Changed title";
  two.articles[0].authors[0].displayName = "Changed author";
  two.articles[0].categories[0].name = "Changed category";
  two.articles[0].tags[0].name = "Changed tag";
  two.articles[0].body.content[0].props.html = "Changed body";
  assert.deepEqual(one, before);
  assert.notEqual(two.authors[0].displayName, "Changed author");
  assert.notEqual(two.categories[0].name, "Changed category");
  assert.notEqual(two.tags[0].name, "Changed tag");
  assert.deepEqual(createDemoArticleDataset("publication-one"), before);
  for (const post of two.articles) {
    assert.equal(post.publicationId, "publication-two");
    assert.ok(post.authors.every((author) => author.publicationId === "publication-two"));
    assert.ok(
      [...post.tags, ...post.categories].every((item) => item.publicationId === "publication-two"),
    );
  }
});

test("shared demo queries enforce publication and status, featured/category filters and manual order", () => {
  const { articles } = createDemoArticleDataset("preview-publication");
  const query = { source: "latest", count: 24, order: "newest", category: "", ids: [] };
  assert.equal(queryArticles(articles, query, "preview-publication").length, 18);
  assert.equal(queryArticles(articles, query, "another-publication").length, 0);
  assert.ok(
    queryArticles(articles, { ...query, source: "featured" }, "preview-publication").every(
      (post) => post.featured,
    ),
  );
  assert.equal(
    queryArticles(articles, { ...query, source: "featured" }, "preview-publication").length,
    6,
  );
  assert.ok(
    queryArticles(articles, { ...query, category: "Design" }, "preview-publication").every(
      (post) => post.category === "Design",
    ),
  );
  const manual = queryArticles(
    articles,
    { ...query, source: "manual", ids: [articles[4].id, articles[0].id, articles[18].id] },
    "preview-publication",
  );
  assert.deepEqual(
    manual.map((post) => post.id),
    [articles[4].id, articles[0].id],
  );
  assert.ok(manual[0].excerpt && manual[0].tags.length && manual[0].authors.length);
});

test("shared demo sources are opt-in and leave existing article records and saved drafts unchanged", () => {
  const original = publishArticle(library(), "one");
  original.records[0].draft.title = "My existing unsent draft";
  const before = structuredClone(original);
  const memory = new Map([[CONTENT_KEY, JSON.stringify(original)]]);
  const storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
  };
  const savedBytes = storage.getItem(CONTENT_KEY);
  const loaded = createContentRepository(storage).load();
  const environment = {
    articles: publishedArticles(loaded, false),
    placeholderArticles: [],
    publicationId: "flywill",
  };
  assert.equal(articlesForSource(undefined, environment), environment.articles);
  assert.equal(articlesForSource("publication", environment), environment.articles);
  assert.equal(articlesForSource("placeholder", environment), environment.placeholderArticles);
  assert.equal(articlesForSource("demo", environment), environment.articles);
  const demoArticles = createDemoArticleDataset(environment.publicationId).articles;
  const demo = articlesForSource("demo", { ...environment, demoArticles });
  assert.equal(demo.length, 20);
  assert.ok(demo.every((post) => post.publicationId === environment.publicationId));
  assert.equal(storage.getItem(CONTENT_KEY), savedBytes);
  assert.deepEqual(createContentRepository(storage).load(), before);
  assert.deepEqual(original, before);
});

test("local drafts preserve edited samples and skip untouched preview posts", () => {
  assert.deepEqual(localDraftLibrary().records, []);
  const stored = structuredClone(cloudlinePreviewLibrary);
  const changed = stored.records[0];
  changed.draft.title = "My article started from a sample";
  const written = newArticleRecord("my-draft", "2026-12-15");
  stored.records.push(written);
  stored.activeNewsletter = `post:${stored.records[1].id}`;
  const before = structuredClone(stored);
  const loaded = localDraftLibrary(stored);
  assert.deepEqual(loaded.records[0], changed);
  assert.equal(loaded.records.length, 2);
  assert.deepEqual(loaded.records[1].draft.body, written.draft.body);
  assert.equal(loaded.records[1].draft.title, written.draft.title);
  assert.equal(loaded.records[1].id, written.id);
  assert.equal(loaded.activeNewsletter, undefined);
  assert.deepEqual(stored, before);
});

test("all shared demo covers and author avatars are bundled local SVG placeholders", () => {
  const dataset = createDemoArticleDataset();
  for (const post of dataset.articles) {
    const svg = readFileSync(new URL(`../../public${post.image}`, import.meta.url), "utf8");
    assert.ok(svg.includes(`width="${post.imageWidth}"`));
    assert.ok(svg.includes(`height="${post.imageHeight}"`));
    assert.match(svg, /DEMO ARTICLE IMAGE/);
    assert.doesNotMatch(svg, /<script|https?:\/\/(?!www\.w3\.org)/);
  }
  for (const author of dataset.authors) {
    const svg = readFileSync(new URL(`../../public${author.avatarUrl}`, import.meta.url), "utf8");
    assert.ok(svg.includes(author.displayName));
    assert.match(svg, /fictional demo author/);
  }
});
import { contentUrl, normalizedBodyStyle, renderBody, renderRichText } from "./render.ts";
import {
  createContentRepository,
  findArticle,
  publishArticle,
  publishedArticles,
  updateArticleDraft,
  validBody,
  validLibrary,
} from "./library.ts";
import { articleEmailTemplate, prepareArticleEmail } from "./email-template.ts";
import { emailStyle, renderNewsletter } from "../puck/newsletter/render.ts";
import {
  blankNewsletterDesign,
  createPostFromTemplate,
  newsletterBody,
  saveNewsletterTemplate,
  updateNewsletterTemplateDraft,
  upgradeNewsletterTemplates,
} from "./templates.ts";

const block = (type, id, props = {}) => ({
  type,
  props: { id, name: id, style: { ...defaultBodyStyle }, ...props },
});
const body = () => ({
  root: { props: {} },
  content: [
    block("BodyText", "intro", {
      html: "<p>Shared <strong>story</strong> &amp; ideas.</p>",
    }),
    block("BodyColumns", "columns", {
      left: [block("BodyText", "left", { html: "<p>Left content</p>" })],
      right: [block("BodyText", "right", { html: "<p>Right content</p>" })],
    }),
  ],
});
const article = () => ({
  id: "one",
  publicationId: "flywill",
  title: "A shared story",
  slug: "shared-story",
  image: "",
  href: "/articles/shared-story",
  publishedAt: "2026-12-08",
  author: "Demo author",
  readingMinutes: 3,
  category: "Guides",
  featured: false,
  status: "draft",
  excerpt: "Demo",
  emailSubject: "Your weekly story",
  emailPreheader: "Read on",
  body: body(),
});
const library = () => ({
  version: 1,
  records: [{ id: "one", placeholder: false, draft: article() }],
});
test("legacy authors upgrade without losing drafts or mutating the source", () => {
  const source = library();
  source.records[0].draft.author = "Alice / Bob / Alice";
  const before = structuredClone(source);
  const upgraded = upgradeAuthors(source);
  assert.deepEqual(source, before);
  assert.equal(upgraded.authors.length, 2);
  assert.deepEqual(upgraded.records[0].draft.body, before.records[0].draft.body);
  assert.equal(
    withArticleAuthors(upgraded.records[0].draft, upgraded.authors).author,
    "Alice & Bob",
  );
  assert.equal(upgradeAuthors(upgraded), upgraded);
  assert.ok(validLibrary(upgraded));
});
test("ordered authors are publication scoped and public profiles are validated", () => {
  let current = upgradeAuthors(library());
  const bob = {
    id: "bob",
    publicationId: "flywill",
    displayName: "Bob",
    avatarUrl: "/avatar.png",
    bio: "Writer",
  };
  current = saveAuthorProfile(current, bob);
  const selected = selectArticleAuthors(
    current.records[0].draft,
    ["bob", current.authors[0].id],
    current.authors,
  );
  assert.equal(selected.author, "Bob & Demo author");
  const sameIdElsewhere = selectArticleAuthors(
    selected,
    ["bob"],
    [{ ...bob, publicationId: "other", displayName: "Other tenant" }, ...current.authors],
  );
  assert.equal(sameIdElsewhere.author, "Bob");
  assert.throws(() => selectArticleAuthors(selected, ["bob", "bob"], current.authors));
  assert.throws(() =>
    selectArticleAuthors(
      selected,
      ["foreign"],
      [...current.authors, { ...bob, id: "foreign", publicationId: "other" }],
    ),
  );
  assert.throws(() => saveAuthorProfile(current, { ...bob, avatarUrl: "javascript:alert(1)" }));
  assert.throws(() => saveAuthorProfile(current, { ...bob, displayName: " " }));
  assert.equal(
    authorNames([{ displayName: "A" }, { displayName: "B" }, { displayName: "C" }]),
    "A, B & C",
  );
  for (const value of [
    "//evil.test/a",
    "/\\evil.test/a",
    "https://user:pass@example.com/a",
    "data:image/png,a",
    "https://example.com/\na",
  ])
    assert.equal(authorImageUrl(value), undefined);
  assert.equal(authorImageUrl("https://cdn.example.com/a.png"), "https://cdn.example.com/a.png");
});
test("publishing freezes ordered author snapshots; website can resolve updated profiles", () => {
  let current = upgradeAuthors(library());
  const id = current.authors[0].id;
  current = publishArticle(current, "one");
  const published = structuredClone(current.records[0].published);
  current = saveAuthorProfile(current, {
    ...current.authors[0],
    displayName: "Updated name",
    avatarUrl: "/new.png",
  });
  assert.deepEqual(current.records[0].published, published);
  assert.equal(resolveAuthors(published, current.authors)[0].displayName, "Updated name");
  assert.equal(resolveAuthors(published)[0].displayName, "Demo author");
  const prepared = prepareArticleEmail(
    published,
    template(),
    "https://flywill.example",
    "2026-12-09",
  );
  assert.match(prepared.html, /Demo author/);
  assert.doesNotMatch(prepared.html, /Updated name/);
  assert.equal(prepared.article.authors[0].id, id);
  const empty = {
    ...current,
    records: [
      {
        ...current.records[0],
        draft: selectArticleAuthors(current.records[0].draft, [], current.authors),
      },
    ],
  };
  assert.throws(() => publishArticle(empty, "one"), /at least one author/);
  const missing = structuredClone(current);
  missing.records[0].draft.authorIds = ["missing"];
  assert.throws(() => publishArticle(missing, "one"), /at least one author/);
});
test("share links encode the public article URL and reject unsafe schemes", () => {
  const links = articleShareLinks("/articles/a-story", "https://flywill.example", "AI & ideas");
  assert.equal(links.length, 3);
  assert.equal(
    new URL(links[0].href).searchParams.get("url"),
    "https://flywill.example/articles/a-story",
  );
  assert.equal(new URL(links[0].href).searchParams.get("text"), "AI & ideas");
  assert.equal(
    new URL(links[1].href).searchParams.get("url"),
    "https://flywill.example/articles/a-story",
  );
  assert.equal(
    new URL(links[2].href).searchParams.get("u"),
    "https://flywill.example/articles/a-story",
  );
  assert.deepEqual(
    articleShareLinks("javascript:alert(1)", "https://flywill.example", "Title"),
    [],
  );
});
test("article layout upgrade preserves edits and only replaces untouched starters", () => {
  const old = {
    root: { props: { title: "Article" } },
    content: [{ type: "ArticleTitle", props: { id: "title", style: { fontSize: 46 } } }],
  };
  const next = {
    ...old,
    content: [{ type: "ArticleExcerpt", props: { id: "excerpt", style: {} } }],
  };
  const normalized = structuredClone(old);
  normalized.root.props.id = "root";
  normalized.root.props.partOnly = false;
  normalized.zones = {};
  normalized.root.readOnly = {};
  normalized.content[0].readOnly = {};
  assert.deepEqual(upgradeArticleLayout(normalized, old, next), next);
  assert.deepEqual(upgradeArticleLayout(undefined, old, next), next);
  const edited = structuredClone(old);
  edited.content[0].props.style.fontSize = 44;
  assert.equal(upgradeArticleLayout(edited, old, next), edited);
  const permissions = structuredClone(normalized);
  permissions.content[0].readOnly = { delete: true };
  assert.equal(upgradeArticleLayout(permissions, old, next), permissions);
  assert.equal(upgradeArticleLayout(next, old, next), next);
});
const template = () => ({
  root: {
    props: { subject: "Template subject", preheader: "Template preview" },
  },
  content: [
    {
      type: "EmailHeader",
      props: {
        id: "header",
        name: "Brand",
        text: "Cloudline",
        style: emailStyle(),
      },
    },
    {
      type: "EmailText",
      props: {
        id: "sample",
        name: "Old example",
        text: "Example story to replace",
        style: emailStyle(),
      },
    },
    {
      type: "EmailFooter",
      props: {
        id: "footer",
        name: "Footer",
        text: "Publication details",
        unsubscribeLabel: "Unsubscribe",
        unsubscribeUrl: "{{unsubscribe_url}}",
        style: emailStyle(),
      },
    },
  ],
});
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    values,
  };
}

const design = () => ({
  name: "My weekly letter",
  body: body(),
  email: articleEmailTemplate(template()),
});
const newRecord = (id) => ({
  id,
  placeholder: false,
  draft: {
    ...article(),
    id,
    slug: `story-${id}`,
    href: `/articles/story-${id}`,
  },
});
test("opening or revisiting a saved template does not create false draft changes", () => {
  const original = saveNewsletterTemplate(library(), "saved", design());
  assert.equal(
    updateNewsletterTemplateDraft(original, "saved", structuredClone(design())),
    original,
  );
  const normalized = structuredClone(design());
  normalized.body.root.props.id = "generated-editor-root";
  normalized.body.content[0].readOnly = {};
  normalized.body.zones = {};
  assert.equal(updateNewsletterTemplateDraft(original, "saved", normalized), original);
  const changed = updateNewsletterTemplateDraft(original, "saved", {
    ...design(),
    name: "An authored change",
  });
  assert.ok(changed.templates[0].draft);
  const reverted = updateNewsletterTemplateDraft(changed, "saved", design());
  assert.equal(reverted.templates[0].draft, undefined);
  assert.equal(changed.templates[0].draft.name, "An authored change");
});
test("existing newsletter designs import once without altering stories or source layouts", () => {
  const source = template(),
    before = structuredClone(source),
    original = library();
  const upgraded = upgradeNewsletterTemplates(original, source);
  assert.equal(upgraded.templates.length, 1);
  assert.equal(upgraded.records, original.records);
  assert.deepEqual(
    upgraded.templates[0].email.content.map((node) => node.type),
    ["EmailHeader", "EmailArticleBody", "EmailFooter"],
  );
  assert.ok(upgraded.templates[0].body.content[0].props.html.includes("Example story to replace"));
  assert.deepEqual(source, before);
  assert.equal(original.templates, undefined);
  assert.equal(upgradeNewsletterTemplates(upgraded, source), upgraded);
  const empty = { ...original, templates: [] };
  assert.equal(upgradeNewsletterTemplates(empty, source), empty);
});
test("blank and template starts create independent post bodies and email layouts", () => {
  const original = library(),
    source = design(),
    copy = structuredClone(source);
  const first = createPostFromTemplate(original, newRecord("two"), source, "my-template");
  const second = createPostFromTemplate(first, newRecord("three"), source, "my-template");
  const one = second.records[1].draft,
    two = second.records[2].draft;
  assert.notEqual(one.body.content[0].props.id, two.body.content[0].props.id);
  assert.notEqual(one.emailTemplate.content[0].props.id, two.emailTemplate.content[0].props.id);
  one.body.content[0].props.html = "Changed story";
  one.emailTemplate.content[0].props.text = "Changed brand";
  assert.equal(two.body.content[0].props.html, copy.body.content[0].props.html);
  assert.deepEqual(source, copy);
  const blank = createPostFromTemplate(original, newRecord("blank"), blankNewsletterDesign())
    .records[1].draft;
  assert.equal(blank.body.content.length, 0);
  assert.equal(
    blank.emailTemplate.content.filter((node) => node.type === "EmailArticleBody").length,
    1,
  );
  assert.equal(original.records.length, 1);
});
test("Logoipsum's sample issue renders the same five editable images in email and on the web", () => {
  const template = logoipsumNewsletterTemplate;
  const issue = logoipsumSampleIssue;
  assert.ok(issue);
  assert.equal(issue.body, template.body);
  assert.equal(issue.emailTemplate, template.email);
  const origin = "https://publication.example";
  const email = renderNewsletter(template.email, { article: issue, baseUrl: origin });
  const web = renderBody(issue.body, "web");
  assert.deepEqual(email.issues, []);
  assert.deepEqual(web.issues, []);
  assert.ok(email.html.includes(origin + "/templates/logoipsum/brand/logo-email.png"));
  assert.ok(email.html.includes("{{unsubscribe_url}}"));
  assert.ok(email.html.includes("background-color:#612624"));
  const images = issue.body.content.filter((block) => block.type === "BodyImage");
  assert.equal(images.length, 5);
  for (const { props } of images) {
    assert.ok(web.html.includes(`src="${props.src}"`));
    assert.ok(email.html.includes(`src="${origin}${props.src}"`));
  }

  const record = newRecord("logoipsum-copy");
  const started = createPostFromTemplate(library(), record, template, "default:" + template.id);
  assert.equal(started.records.length, 2);
  const draft = started.records[1].draft;
  assert.equal(draft.templateName, template.name);
  draft.body.content[0].props.html = "<p>My edited opening</p>";
  assert.ok(renderBody(draft.body, "web").html.includes("My edited opening"));
  assert.ok(renderNewsletter(draft.emailTemplate, { article: draft, baseUrl: origin }).html.includes("My edited opening"));
  assert.ok(!template.body.content[0].props.html.includes("My edited opening"));
});

test("template drafts remain separate from saved starters until explicitly saved", () => {
  const saved = saveNewsletterTemplate(library(), "saved", design());
  const draft = {
    ...design(),
    name: "Edited template",
    body: {
      root: { props: {} },
      content: [block("BodyText", "edited", { html: "<p>New template content</p>" })],
    },
  };
  const edited = updateNewsletterTemplateDraft(saved, "saved", draft);
  assert.equal(edited.templates[0].name, "My weekly letter");
  assert.equal(edited.templates[0].draft.name, "Edited template");
  const beforeCommit = createPostFromTemplate(edited, newRecord("two"), edited.templates[0]);
  assert.ok(beforeCommit.records[1].draft.body.content[0].props.html.includes("Shared"));
  const committed = saveNewsletterTemplate(beforeCommit, "saved", draft);
  assert.equal(committed.templates[0].draft, undefined);
  assert.ok(committed.records[1].draft.body.content[0].props.html.includes("Shared"));
  assert.ok(
    createPostFromTemplate(
      committed,
      newRecord("three"),
      committed.templates[0],
    ).records[2].draft.body.content[0].props.html.includes("New template content"),
  );
  assert.equal(saved.templates[0].draft, undefined);
});
test("saving copies cannot overwrite a default ID or carry an old template draft", () => {
  const source = {
    ...design(),
    id: "default-template",
    draft: { ...design(), name: "Unrelated draft" },
  };
  const saved = saveNewsletterTemplate(library(), "new-copy", source);
  assert.equal(saved.templates[0].id, "new-copy");
  assert.equal(saved.templates[0].draft, undefined);
  assert.equal(source.id, "default-template");
});
test("published posts and prepared emails retain the selected template snapshot", () => {
  const source = design();
  source.email.content[0].props.text = "Selected brand";
  const started = createPostFromTemplate(library(), newRecord("two"), source);
  const published = publishArticle(started, "two", "https://publication.example");
  source.email.content[0].props.text = "Later template change";
  const fallback = template();
  fallback.content[0].props.text = "Fallback brand";
  const payload = prepareArticleEmail(
    published.records[1].published,
    fallback,
    "https://publication.example",
    "2026-12-08T12:00:00Z",
  );
  assert.ok(payload.html.includes("Selected brand"));
  assert.ok(!payload.html.includes("Fallback brand"));
  assert.ok(!payload.html.includes("Later template change"));
  const invalid = structuredClone(started);
  invalid.records[1].draft.emailTemplate.content =
    invalid.records[1].draft.emailTemplate.content.filter(
      (node) => node.type !== "EmailArticleBody",
    );
  assert.throws(() => publishArticle(invalid, "two"), /Newsletter body/);
});
test("saved template libraries roundtrip with drafts, selection and legacy compatibility", () => {
  const storage = memoryStorage(),
    repo = createContentRepository(storage);
  repo.load();
  const saved = saveNewsletterTemplate(library(), "saved", design());
  const edited = updateNewsletterTemplateDraft(saved, "saved", {
    ...design(),
    name: "Draft name",
  });
  edited.activeNewsletter = "template:saved";
  repo.save(edited);
  const restored = createContentRepository(storage).load();
  assert.equal(restored.templates[0].draft.name, "Draft name");
  assert.equal(restored.activeNewsletter, "template:saved");
  assert.equal(validLibrary(library()), true);
  const invalid = structuredClone(restored);
  invalid.templates[0].draft.body.content[0].type = "RawHtml";
  assert.equal(validLibrary(invalid), false);
  const duplicate = structuredClone(restored);
  duplicate.templates.push(duplicate.templates[0]);
  assert.equal(validLibrary(duplicate), false);
});
test("newsletter import keeps bold copy and nested column content editable", () => {
  const source = template();
  source.content[1].props.style = emailStyle({ weight: "Bold" });
  source.content.splice(2, 0, {
    type: "EmailColumns",
    props: {
      id: "old-columns",
      name: "Columns",
      style: emailStyle(),
      left: [
        {
          type: "EmailText",
          props: {
            id: "old-left",
            name: "Left",
            style: emailStyle(),
            text: "Left story",
          },
        },
      ],
      right: [],
    },
  });
  const converted = newsletterBody(source);
  assert.ok(converted.content[0].props.html.includes("<strong>Example story to replace</strong>"));
  assert.equal(converted.content[1].type, "BodyColumns");
  assert.ok(converted.content[1].props.left[0].props.html.includes("Left story"));
  assert.equal(validBody(converted), true);
});

test("one body renders formatted content in web and email with independent layouts", () => {
  const source = article(),
    original = structuredClone(source);
  const web = renderBody(source.body, "web");
  const email = renderNewsletter(articleEmailTemplate(template()), {
    article: source,
  });
  assert.deepEqual(web.issues, []);
  assert.deepEqual(email.issues, []);
  for (const text of [
    "Shared <strong>story</strong> &amp; ideas.",
    "Left content",
    "Right content",
  ]) {
    assert.ok(web.html.includes(text));
    assert.ok(email.html.includes(text));
  }
  assert.ok(web.html.includes("display:grid"));
  assert.ok(!email.html.includes("display:grid"));
  assert.ok(email.html.includes('role="presentation"'));
  assert.ok(email.html.includes("{{unsubscribe_url}}"));
  assert.ok(email.html.includes("<title>Your weekly story</title>"));
  assert.ok(email.html.includes("Read on"));
  source.body.content[0].props.html = "<p>A new shared paragraph</p>";
  assert.ok(renderBody(source.body, "web").html.includes("A new shared paragraph"));
  assert.ok(
    renderNewsletter(articleEmailTemplate(template()), {
      article: source,
    }).html.includes("A new shared paragraph"),
  );
  assert.deepEqual(
    original.body.content[0].props.html,
    "<p>Shared <strong>story</strong> &amp; ideas.</p>",
  );
});
test("published records stay unchanged while drafts are edited; publishing is explicit", () => {
  const original = library(),
    published = publishArticle(original, "one");
  const nextDraft = {
    ...published.records[0].draft,
    title: "Changed draft",
    body: {
      root: { props: {} },
      content: [block("BodyText", "changed", { html: "<p>Edited body</p>" })],
    },
  };
  const edited = updateArticleDraft(published, "one", nextDraft);
  nextDraft.title = "External mutation";
  assert.equal(findArticle(edited, "shared-story").title, "A shared story");
  assert.equal(findArticle(edited, "shared-story", true).title, "Changed draft");
  assert.equal(findArticle(publishArticle(edited, "one"), "shared-story").title, "Changed draft");
  assert.equal(original.records[0].published, undefined);
  assert.equal(publishedArticles(original).length, 0);
  assert.equal(publishedArticles(edited, false).length, 1);
  assert.equal(publishedArticles(edited, true).length, 0);
});
test("publishing rejects duplicate slugs, invalid metadata and missing/invalid content", () => {
  const source = library();
  source.records.push({
    id: "two",
    placeholder: false,
    draft: { ...article(), id: "two" },
  });
  assert.throws(() => publishArticle(source, "one"), /slug/);
  for (const [patch, message] of [
    [{ title: "" }, /title/],
    [{ slug: "../bad" }, /slug/],
    [{ author: "" }, /author/],
    [{ publishedAt: "" }, /date/],
    [{ body: { root: { props: {} }, content: [] } }, /content/],
  ]) {
    const source = library();
    source.records[0].draft = { ...source.records[0].draft, ...patch };
    assert.throws(() => publishArticle(source, "one"), message);
  }
});
test("body validation protects structure, IDs, depth and library ownership", () => {
  assert.equal(validBody(body()), true);
  assert.equal(validLibrary(library()), true);
  const duplicate = body();
  duplicate.content.push(duplicate.content[0]);
  assert.equal(validBody(duplicate), false);
  const bad = body();
  bad.content[0].type = "RawHtml";
  assert.equal(validBody(bad), false);
  let nested = block("BodyText", "bottom", { html: "Hi" });
  for (let i = 0; i < 10; i++) nested = block("BodyContainer", `nest-${i}`, { content: [nested] });
  assert.equal(validBody({ root: { props: {} }, content: [nested] }), false);
  const source = library();
  source.records[0].draft.publicationId = "another-publication";
  assert.equal(validLibrary(source), false);
  assert.equal(validLibrary({ version: 1, records: [] }), true);
});
test("rich text preserves formatting and safely rebuilds text and links", () => {
  const unsafe =
    '<p onclick="bad()">A &amp; B <strong>bold</strong><a href="java&#x73;cript:alert(1)">bad</a><img src=x onerror=bad()><script>alert(1)</script></p>';
  const html = renderRichText(unsafe);
  assert.ok(html.includes("A &amp; B <strong>bold</strong>"));
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("<script"));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(!html.includes("<p onclick"));
  assert.ok(
    renderRichText('<a href="/articles/story">Open</a>', {
      email: true,
      baseUrl: "https://publication.example/path",
    }).includes('href="https://publication.example/articles/story"'),
  );
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,x",
    "//evil.example/image",
    "/\\evil.example/image",
    "https://example.com/\nimage",
  ]) {
    assert.equal(contentUrl(url, { image: true, baseUrl: "https://publication.example" }), null);
  }
  assert.equal(contentUrl("/image.png", { image: true, web: true }), "/image.png");
});
test("email asset paths require an explicit origin and columns respect available width", () => {
  const source = {
    root: { props: {} },
    content: [
      block("BodyImage", "image", { src: "/cover.png", alt: 'A "cover"' }),
      block("BodyButton", "button", {
        href: "/articles/story",
        label: "Read story",
      }),
    ],
  };
  const absent = renderBody(source, "email");
  assert.equal(absent.issues.length, 2);
  const rendered = renderBody(source, "email", "https://publication.example", 400);
  assert.deepEqual(rendered.issues, []);
  assert.ok(rendered.html.includes('src="https://publication.example/cover.png"'));
  assert.ok(rendered.html.includes('width="376"'));
  assert.ok(rendered.html.includes('alt="A &quot;cover&quot;"'));
  assert.ok(!rendered.html.includes('href="/articles'));
  const normalized = normalizedBodyStyle({
    color: "red;display:none",
    padding: -20,
    fontSize: Infinity,
    radius: 999,
  });
  assert.equal(normalized.color, defaultBodyStyle.color);
  assert.equal(normalized.padding, 0);
  assert.equal(normalized.radius, 40);
  assert.equal(normalized.fontSize, 18);
});
test("email template adaptation preserves source and existing shared-body placement", () => {
  const source = template(),
    original = structuredClone(source),
    adapted = articleEmailTemplate(source);
  assert.deepEqual(source, original);
  assert.deepEqual(
    adapted.content.map((node) => node.type),
    ["EmailHeader", "EmailArticleBody", "EmailFooter"],
  );
  assert.equal(adapted.content[0].props.text, "Cloudline");
  assert.ok(
    !renderNewsletter(adapted, { article: article() }).html.includes("Example story to replace"),
  );
  const again = articleEmailTemplate(adapted);
  assert.deepEqual(again, adapted);
  assert.notEqual(again, adapted);
  assert.ok(
    renderNewsletter(adapted).issues.some((issue) => issue.message.includes("select an article")),
  );
});
test("prepared email payload freezes content and template from later edits", () => {
  const source = article(),
    layout = template();
  const snapshot = prepareArticleEmail(
    source,
    layout,
    "https://publication.example",
    "2026-12-08T12:00:00Z",
  );
  source.title = "Changed title";
  source.body.content = [];
  layout.content = [];
  assert.equal(snapshot.article.title, "A shared story");
  assert.ok(snapshot.article.body.content.length);
  assert.equal(snapshot.template.content.length, 3);
  assert.ok(snapshot.html.includes("Shared <strong>story"));
});
test("content repository roundtrips drafts/published snapshots and protects newer tabs", () => {
  const storage = memoryStorage(),
    first = createContentRepository(storage),
    second = createContentRepository(storage);
  assert.equal(first.load(), null);
  first.save(publishArticle(library(), "one"));
  const restored = second.load();
  assert.ok(restored.records[0].published);
  assert.equal(restored.records[0].draft.body.content.length, 2);
  const changed = updateArticleDraft(restored, "one", {
    ...restored.records[0].draft,
    title: "New tab title",
  });
  second.save(changed);
  assert.throws(() => first.save(restored), /another tab/);
  assert.equal(JSON.parse(storage.getItem(CONTENT_KEY)).records[0].draft.title, "New tab title");
  assert.ok(storage.getItem(`${CONTENT_KEY}:backup`));
});
test("invalid saved content is retained and never replaced automatically", () => {
  const storage = memoryStorage();
  storage.setItem(CONTENT_KEY, "{broken");
  const repo = createContentRepository(storage);
  assert.throws(() => repo.load(), /could not be read/);
  assert.throws(() => repo.save(library()), /recover/);
  assert.equal(storage.getItem(CONTENT_KEY), "{broken");
  storage.setItem(CONTENT_KEY, JSON.stringify({ version: 99, records: [] }));
  assert.throws(() => repo.load(), /recovery/);
});

test("API posts map to editor articles, and saving sends only the fields that changed", () => {
  const id = "01a2743d-052d-774a-bf74-f3abe0b567a2";
  const post = {
    id,
    version: 3,
    status: "DRAFT",
    title: "Hello",
    slug: "hello",
    excerpt: "",
    coverUrl: null,
    body: { root: { props: {} }, content: [] },
    emailSubject: "",
    emailPreheader: "",
    emailLayout: null,
    featured: false,
    readingMinutes: null,
    sendEmail: false,
    publishOnWeb: true,
    reviewRequestedAt: null,
    publishedAt: null,
    updatedAt: "2026-12-14T10:00:00.000Z",
    byline: "Ada",
    authorIds: ["a1"],
    authors: [{ id: "a1", displayName: "Ada", bio: null }],
    categories: [],
    published: null,
  };
  const saved = toArticle(post);
  assert.equal(saved.image, "");
  assert.equal(saved.readingMinutes, 3);
  assert.equal(saved.status, "draft");
  assert.deepEqual(postChanges(saved, structuredClone(saved), new Set(["a1"])), {});

  const edited = {
    ...saved,
    title: "Hello again",
    image: "  ",
    sendEmail: true,
    body: { root: { props: {} }, content: [{ type: "BodyDivider", props: { id: "d" } }] },
    authorIds: ["a1", "local-author"],
  };
  // The unknown local author isn't sent, so the API never sees an id it doesn't have.
  assert.deepEqual(postChanges(saved, edited, new Set(["a1"])), {
    title: "Hello again",
    coverUrl: null,
    sendEmail: true,
    body: edited.body,
  });

  assert.deepEqual(remotePostTarget("?publication=" + id + "&post=" + id), {
    publicationId: id,
    postId: id,
    templateId: null,
  });
  assert.equal(remotePostTarget("?publication=" + id), null);
  assert.equal(remotePostTarget("?publication=x&post=" + id), null);
});

test("email template edits become draft, save and discard calls for the API", () => {
  const doc = (text) => ({
    root: { props: {} },
    content: [{ type: "EmailFooter", props: { id: "f", text } }],
  });
  const base = { id: "t1", name: "Weekly", body: doc("b"), email: doc("e") };
  const saved = [
    base,
    {
      id: "t2",
      name: "Other",
      body: doc("b"),
      email: doc("e"),
      draft: { name: "Other", body: doc("x"), email: doc("e") },
    },
  ];
  // Untouched templates send nothing.
  assert.deepEqual(templateOps(saved, saved), []);
  const draft = { name: "Weekly", body: doc("new"), email: doc("e") };
  assert.deepEqual(templateOps(saved, [{ ...base, draft }, saved[1]]), [
    { type: "draft", id: "t1", design: draft },
  ]);
  // "Save template" changes the saved design; a dropped draft is discarded.
  const now = [
    { id: "t1", ...draft },
    { ...saved[1], draft: undefined },
  ];
  assert.deepEqual(templateOps(saved, now), [
    { type: "save", id: "t1", design: draft },
    { type: "discard", id: "t2" },
  ]);
  // Templates the API doesn't have yet are created separately, not here.
  assert.deepEqual(templateOps(saved, [...saved, { id: "local", ...draft }]), []);
  assert.deepEqual(
    remotePostTarget(
      "?publication=" +
        "01a2743d-052d-774a-bf74-f3abe0b567a2" +
        "&template=01a2743d-052d-774a-bf74-f3abe0b567a3",
    ),
    {
      publicationId: "01a2743d-052d-774a-bf74-f3abe0b567a2",
      postId: null,
      templateId: "01a2743d-052d-774a-bf74-f3abe0b567a3",
    },
  );
});
