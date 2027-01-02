import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { templateWebImage } from "../lib/template-images.ts";
import { postAccessHint } from "./post-access.ts";
import { postChanges, remotePostTarget, templateOps, toArticle } from "./remote-post.ts";
import { MAX_POST_CATEGORIES, withPostCategory } from "./post-categories.ts";
import { createDemoArticleDataset, DEMO_PUBLICATION_ID, isDemoArticle } from "./demo/articles.ts";
import { articlesForSource, publishedDemoArticles, sectionArticles } from "../puck/website/article-source.ts";
import { cloudlinePreviewLibrary, localDraftLibrary, newArticleRecord } from "./fixtures.ts";
import { queryArticles } from "../puck/website/queries.ts";
import { upgradeContentBranding } from "../puck/website/templates/cloudline/branding.ts";
import { logoipsumNewsletterTemplate } from "./logoipsum-newsletter.ts";
import { defaultNewsletterTemplates } from "./template-defaults.ts";
import { logoipsumSampleIssue } from "../puck/website/templates/logoipsum/article-preview.ts";
import { insertNewsletterSection, newsletterSectionTemplates } from "./section-templates.ts";
import { snapshotEmailSection, isSavedEmailSection, reusableEmailSection, savedSectionImages } from "./saved-email-section.ts";
import { defaultEmailMasthead, emailHeaderBanner, postHeaderSection, selectsPostHeader } from "../puck/newsletter/masthead.ts";
import { pressesEmailLayout, showCanvasBlock } from "./canvas-blocks.ts";
import postcss from "postcss";
import { returnFocus } from "../components/editor/return-focus.ts";
import { clonePageData } from "../components/editor/workspace-model.ts";
import { withoutPostEnvelope } from "../puck/newsletter/email-envelope.ts";
import {
  destinationChannels, localDateKey, localTimeKey, MAX_TEST_RECIPIENTS, postDestination, reviewEmail, scheduleTime,
  sendBlocker, testRecipients,
} from "./email-delivery.ts";
import { postHasFirstName } from "../puck/shared/first-name.ts";

test("send review checks the current draft and returns editable targets", () => {
  const draft = structuredClone(logoipsumNewsletterTemplate);
  draft.email.root.props.subjectOverride = "A different subject";
  draft.email.root.props.preheaderOverride = "";
  const banner = draft.email.content[0].props.content.find(({ type }) => type === "EmailImage");
  banner.props.style.alt = "";
  const button = { type: "EmailButton", props: { id: "check-this-button", name: "Main story link",
    style: { url: "", label: "Read the story" } } };
  draft.email.content[0].props.content.push(button);
  const before = structuredClone(draft);
  const result = reviewEmail(draft, logoipsumSampleIssue, undefined, "https://publication.test");
  assert.equal(result.subject, "A different subject");
  assert.equal(result.checks.find(({ kind }) => kind === "links").fix.blockId, button.props.id);
  assert.equal(result.checks.find(({ kind }) => kind === "pictures").fix.blockId, banner.props.id);
  assert.equal(result.checks.find(({ kind }) => kind === "envelope").tone, "warning");
  assert.deepEqual(draft, before);
});

test("a hidden header is excluded from review and its references survive template cloning", () => {
  const draft = structuredClone(logoipsumNewsletterTemplate);
  const original = postHeaderLayout(draft.email);
  const header = postHeaderSection(original);
  const banner = emailHeaderBanner(original).banner;
  banner.props.style.alt = "";
  header.props.content.push(emailWidget("EmailUnsubscribe", "header-unsubscribe"));
  draft.email = setPostHeaderVisible(original, false);
  draft.email.content.pop();
  const result = reviewEmail(draft, logoipsumSampleIssue, undefined, "https://publication.test");
  assert.equal(result.checks.find(({ kind }) => kind === "pictures").tone, "pass");
  assert.match(result.checks.find(({ kind }) => kind === "layout").detail, /Unsubscribe/);
  const cloned = clonePageData(draft.email, "clone");
  assert.equal(postHeaderSection(cloned), cloned.content[0]);
  assert.equal(cloned.root.props.showHeader, false);
  assert.equal(emailHeaderBanner(cloned).banner.props.src, banner.props.src);
  assert.notEqual(emailHeaderBanner(cloned).banner.props.id, banner.props.id);
});

test("missing unsubscribe is a blocking layout check", () => {
  const draft = structuredClone(logoipsumNewsletterTemplate);
  draft.email.content.pop();
  const result = reviewEmail(draft, logoipsumSampleIssue, undefined, "https://publication.test");
  assert.equal(result.checks.find(({ kind }) => kind === "layout").tone, "blocking");
  assert.match(result.checks.find(({ kind }) => kind === "layout").detail, /Unsubscribe/);
});

test("a clean email has three checks and never claims its links work", () => {
  const { checks } = reviewEmail(structuredClone(logoipsumNewsletterTemplate), logoipsumSampleIssue, undefined, "https://publication.test");
  assert.deepEqual(checks.map(({ kind }) => kind), ["links", "envelope", "pictures"]);
  assert.match(checks[0].detail, /format checked/);
  assert.doesNotMatch(checks[0].title + checks[0].detail, /links work|just now/i);
});

test("the check before sending blocks exactly what the server refuses", () => {
  const style = { ...defaultBodyStyle };
  const body = (type, props) => (draft) =>
    draft.body.content.push({ type, props: { id: "problem", name: "Problem", style, ...props } });
  const layout = (type, props) => (draft) =>
    draft.email.content.splice(-1, 0, { type, props: { id: "problem", name: "Problem", ...props } });
  const cases = {
    "a mistyped button link": [body("BodyButton", { label: "Go", href: "not a link" }), true],
    "a mistyped picture link": [body("BodyImage", { src: "https://example.org/a.png", alt: "A", href: "not a link" }), true],
    "a picture without an address": [body("BodyImage", { src: "", alt: "A" }), true],
    "a video without an address": [body("BodyVideo", { url: "", thumbnail: "", title: "" }), true],
    "an email button without a link": [layout("EmailButton", { style: { url: "", label: "Go" } }), true],
    "a mistyped profile link": [layout("EmailSocialLinks", { profiles: { x: "not a link" }, style: {} }), true],
    // It gets the post's address, or is left out of an email-only post.
    "an article button without a link": [body("BodyButton", { label: "Go", href: "" }), false],
    "a text link without an address": [body("BodyText", { html: "<p><a>Go</a></p>" }), false],
    "a picture without a description": [body("BodyImage", { src: "https://example.org/a.png", alt: "" }), false],
    // The server fills in the unsubscribe link itself.
    "a footer without its unsubscribe address": [(draft) => {
      draft.email.content.push({ type: "EmailFooter", props: { id: "footer", name: "Footer", text: "", unsubscribeUrl: "", style: emailStyle({}) } });
    }, false],
  };
  for (const [name, [change, refused]] of Object.entries(cases)) {
    const draft = structuredClone(logoipsumNewsletterTemplate);
    change(draft);
    const send = () => prepareArticleEmail({ ...logoipsumSampleIssue, body: draft.body, emailTemplate: draft.email }, draft.email,
      "https://app.example", "2026-12-29", { unsubscribeUrl: "{{unsubscribe_url}}", postUrl: "https://jane.example/articles/story" });
    if (refused) assert.throws(send, undefined, name);
    else assert.doesNotThrow(send, name);
    const { checks } = reviewEmail(draft, logoipsumSampleIssue, undefined, "https://app.example");
    const blocking = checks.filter(({ tone }) => tone === "blocking");
    if (blocking[0]?.kind === "links") assert.equal(blocking[0].title, "One link needs attention", name);
    assert.equal(blocking.length > 0, refused, name);
    if (refused) assert.deepEqual(blocking.map(({ fix }) => fix), [{ label: "Show me", blockId: "problem" }], name);
  }
});

test("post destinations round-trip through the website and email switches", () => {
  assert.equal(postDestination({}), "both");
  for (const destination of ["both", "email", "web"]) {
    assert.equal(postDestination(destinationChannels(destination)), destination);
  }
  assert.deepEqual(destinationChannels("web"), { publishOnWeb: true, sendEmail: false });
  assert.deepEqual(destinationChannels("email"), { publishOnWeb: false, sendEmail: true });
});

test("an unsaved or saving draft blocks sending before its audience is considered", () => {
  const ready = { saving: false, missing: false, count: 764 };
  assert.equal(sendBlocker({}, ready), undefined);
  assert.equal(sendBlocker({}), undefined);
  assert.match(sendBlocker({ saveError: "Could not save", saving: true }, ready).message, /aren’t saved/);
  assert.deepEqual(sendBlocker({ saving: true }, { ...ready, count: 0 }), { message: "Saving your latest changes…", pending: true });
  assert.match(sendBlocker({}, { ...ready, count: 0 }).message, /no eligible readers/);
  assert.match(sendBlocker({}, { ...ready, sample: true }).message, /sample data/);
});

test("test recipients are normalized and reject invalid or duplicate addresses", () => {
  assert.deepEqual(testRecipients([" editor@example.test ", "review@example.test"]), { addresses: ["editor@example.test", "review@example.test"] });
  assert.match(testRecipients(["Editor@example.test", "editor@example.test"]).error, /once/);
  assert.match(testRecipients(["editor@example.test,other@example.test"]).error, /valid email/);
  assert.match(testRecipients(["editor@example.test", ""]).error, /valid email/);
});

test("sending includes the typed address even before Add and validates the combined list", () => {
  const added = ["me@example.test"];
  assert.deepEqual(testRecipients(added, " next@example.test ").addresses, [...added, "next@example.test"]);
  assert.deepEqual(testRecipients(added, "   ").addresses, added);
  assert.match(testRecipients(added, "ME@example.test").error, /once/);
  assert.match(testRecipients(added, "invalid").error, /valid/);
  assert.match(testRecipients(Array.from({ length: 5 }, (_, i) => i + "@example.test"), "extra@example.test").error, /at most/);
  assert.deepEqual(added, ["me@example.test"]);
});

test("one test email goes to a few addresses at most", () => {
  const addresses = Array.from({ length: MAX_TEST_RECIPIENTS + 1 }, (_, i) => `person${i}@example.com`);
  assert.equal(testRecipients(addresses.slice(1)).addresses.length, MAX_TEST_RECIPIENTS);
  assert.match(testRecipients(addresses).error, /at most/);
});

test("a planned time opens again as the same date and time in its own zone", () => {
  const { scheduledAt } = scheduleTime("2027-03-09", "00:05", "Australia/Sydney", Date.parse("2027-01-01"));
  const planned = new Date(scheduledAt);
  assert.equal(localDateKey(planned, "Australia/Sydney"), "2027-03-09");
  assert.equal(localTimeKey(planned, "Australia/Sydney"), "00:05");
});

test("schedule uses the chosen time zone and rejects past, skipped, and repeated times", () => {
  const now = Date.parse("2027-01-01T00:00:00Z");
  assert.deepEqual(scheduleTime("2027-01-14", "09:00", "Asia/Karachi", now), {
    scheduledAt: "2027-01-14T04:00:00.000Z", timeZone: "Asia/Karachi",
  });
  assert.equal(localDateKey(new Date("2027-01-01T03:00:00Z"), "America/New_York"), "2026-12-31");
  assert.match(scheduleTime("2026-12-31", "09:00", "UTC", now).error, /future/);
  assert.match(scheduleTime("2027-02-31", "09:00", "UTC", now).error, /valid date/);
  assert.match(scheduleTime("2027-03-14", "02:30", "America/New_York", now).error, /skipped or repeated/);
  assert.match(scheduleTime("2027-11-07", "01:30", "America/New_York", now).error, /skipped or repeated/);
});

test("saved email sections preserve nested layout, with optional authored content", () => {
  const source = structuredClone(newsletterSectionTemplates.find(({ id }) => id === "side-story").section);
  const columns = source.props.content[0];
  const picture = columns.props.left[0];
  picture.props.src = "/private-photo.jpg";
  picture.props.crop = { src: "/private-original.jpg", x: 0, y: 0.25, width: 1, height: 0.75 };
  picture.props.href = "https://publication.test/private-link";
  picture.props.style.alt = "Private photo description";
  picture.props.style.backgroundImageMobile = "/private-mobile.jpg";
  const copy = columns.props.right[1];
  copy.props.name = "Private name";
  copy.props.text = "Private copy";
  copy.props.inlineContent = { html: '<ul><li><strong>Private item</strong> <a href="https://example.com/private-link">Private link</a></li></ul>' };
  const original = structuredClone(source);
  const appearance = { colors: [], headingFont: "Georgia" };
  const layout = snapshotEmailSection(source, false, appearance);
  const withContent = snapshotEmailSection(source, true, appearance);
  const layoutColumns = layout.props.content[0];
  assert.deepEqual(layoutColumns.props.columnLayout, columns.props.columnLayout);
  assert.equal(layoutColumns.props.stackOnMobile, true);
  assert.equal(layoutColumns.props.right[0].props.style.font, "Georgia");
  assert.equal(layoutColumns.props.right[0].props.style.useEmailFont, false);
  assert.match(layoutColumns.props.right[1].props.inlineContent.html, /^<ul><li><strong>Your text here<\/strong> <u>Your text here<\/u><\/li><\/ul>$/);
  assert.doesNotMatch(JSON.stringify(layout), /private|Private/);
  assert.deepEqual(savedSectionImages(layout), []);
  assert.deepEqual(savedSectionImages(withContent), ["/private-photo.jpg"]);
  assert.deepEqual(withContent.props.content[0].props.left[0].props.crop, picture.props.crop);
  assert.equal(withContent.props.content[0].props.left[0].props.href, picture.props.href);
  assert.equal(withContent.props.content[0].props.right[1].props.text, "Private copy");
  assert.deepEqual(source, original);
});

test("layout-only headers drop custom logo assets and saved copies receive new nested ids", () => {
  const source = structuredClone(newsletterSectionTemplates.find(({ id }) => id === "color-header").section.props.content[0]);
  source.props.masthead = { ...defaultEmailMasthead, logoSource: "custom", logoSrc: "/my-logo.png", lineLogoSrc: "/credit.png",
    words: "A custom line", strength: 71, logoSize: 54 };
  source.props.bannerStyle = { paddingLeft: 6, borderColor: "#2370D5", borderWidth: 2, radius: 15 };
  const root = reusableEmailSection(source);
  const snapshot = snapshotEmailSection(root, false, { colors: [{ source: "#2370D5", value: "#FF7045" }] });
  assert.ok(isSavedEmailSection({ id: "example", name: "Header layout", includeContent: false, section: snapshot }));
  const props = snapshot.props.content[0].props;
  assert.equal(props.masthead.logoSize, 54);
  assert.equal(props.masthead.strength, 71);
  assert.deepEqual(props.bannerStyle, { ...source.props.bannerStyle, borderColor: "#FF7045" });
  assert.doesNotMatch(JSON.stringify(snapshot), /my-logo|credit.png|A custom line/);
  const preset = { name: "Header layout", section: snapshot, category: "Saved" };
  const first = insertNewsletterSection({ root: { props: {} }, content: [] }, preset, 0);
  const second = insertNewsletterSection(first, preset, 1);
  assert.notEqual(second.content[0].props.id, second.content[1].props.id);
  assert.notEqual(second.content[0].props.content[0].props.id, second.content[1].props.content[0].props.id);
  second.content[0].props.content[0].props.masthead.logoSize = 80;
  second.content[0].props.content[0].props.bannerStyle.paddingLeft = 16;
  assert.equal(second.content[1].props.content[0].props.bannerStyle.paddingLeft, 6);
  assert.equal(second.content[1].props.content[0].props.masthead.logoSize, 54);
  assert.equal(props.masthead.logoSize, 54);
});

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
import { BODY_HEADING_SIZES, defaultBodyStyle, CONTENT_KEY } from "./model.ts";
import { createWelcomeDesign, openWelcomeDesign, renderWelcomeEmail, welcomePersonalization, welcomeStarters } from "./welcome-email.ts";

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
  assert.deepEqual(loaded.records[0], {
    ...changed,
    draft: {
      ...changed.draft,
      emailSubject: changed.draft.title,
      emailPreheader: changed.draft.excerpt,
    },
  });
  assert.equal(loaded.records.length, 2);
  assert.deepEqual(loaded.records[1].draft.body, written.draft.body);
  assert.equal(loaded.records[1].draft.title, written.draft.title);
  assert.equal(loaded.records[1].id, written.id);
  assert.equal(loaded.activeNewsletter, undefined);
  assert.deepEqual(stored, before);
});

test("the demo dataset contains local fallback illustrations and author avatars", () => {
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

test("website previews share nine optimized local covers across their published demo articles", () => {
  const covers = new Set(publishedDemoArticles.map(({ image }) => image));
  assert.equal(covers.size, 9);
  assert.equal(publishedDemoArticles.length, 18);
  for (const cover of covers) {
    assert.match(cover, /^\/demo-content\/articles\/[a-z-]+\.webp$/);
    const file = readFileSync(new URL(`../../public${cover}`, import.meta.url));
    assert.equal(file.toString("ascii", 8, 12), "WEBP");
    assert.ok(file.length < 50_000, `${cover} should be under 50 KB`);
  }
});
import { bodyButtonCss, bodyButtonStyle, changeBodyButton, contentUrl, normalizedBodyStyle, renderBody, renderRichText } from "./render.ts";
import { BUTTON_SIZES, NEW_BUTTON, NEW_EMAIL_BUTTON, buttonSizePatch, buttonVariant, buttonVariantPatch } from "../puck/shared/button-presets.ts";

test("inline font, size and color render safely in web and email with palette links intact", () => {
  const source = '<span data-budgetly-font="Georgia" onclick="alert(1)"><span data-budgetly-size="24px"><span data-budgetly-color="#2370D5" style="position:fixed">Styled</span> <span data-budgetly-color="#2370D5FF">Independent</span></span></span>';
  const palette = { colors: [{ source: "#2370D5", value: "#7B3030" }] };
  for (const email of [false, true]) {
    const html = renderRichText(source, { email, palette });
    assert.match(html, /font-family:Georgia,\s*serif;/);
    assert.match(html, /font-size:24px;/);
    assert.match(html, /color:#7B3030;/);
    assert.match(html, /color:#2370D5;/);
    assert.doesNotMatch(html, /onclick|position:fixed|#2370D5FF;/);
  }
  const unsafe = renderRichText('<span data-budgetly-font="Arial;position:fixed">Unsafe</span><span data-budgetly-size="9999px">Huge</span>');
  assert.doesNotMatch(unsafe, /<span|style="/);
});

test("shared buttons keep their legacy colors and render authored colors in Email and Web", () => {
  const props = {
    id: "read-more", name: "Read more", label: "Read more", href: "https://publication.example/article",
    style: { ...defaultBodyStyle, background: "#F0F0F0", color: "#333333" },
  };
  const source = { root: { props: {} }, content: [{ type: "BodyButton", props }] };
  const legacy = structuredClone(source);
  for (const channel of ["email", "web"]) {
    const rendered = renderBody(source, channel);
    assert.deepEqual(rendered.issues, []);
    assert.match(rendered.html, /background-color:#2370d5;color:#ffffff/);

    const custom = structuredClone(source);
    Object.assign(custom.content[0].props.style, { buttonFill: "#214C39", buttonTextColor: "#E6F0EB" });
    assert.match(renderBody(custom, channel).html, /background-color:#214C39;color:#E6F0EB/);

    custom.content[0].props.style.buttonFill = "red;background-image:url(https://publication.example)";
    assert.match(renderBody(custom, channel).html, /background-color:#2370d5;color:#E6F0EB/);
  }
  assert.deepEqual(source, legacy);
});
import {
  createContentRepository,
  findArticle,
  publishArticle,
  publishedArticles,
  updateArticleDraft,
  validBody,
  validLibrary,
} from "./library.ts";
import { articleEmailTemplate, linkBlankButtons, prepareArticleEmail } from "./email-template.ts";
import { emailWidget, postHeaderLayout, postSections, setPostHeaderVisible } from "../puck/newsletter/post-sections.ts";
import { hasUnsubscribe } from "../puck/newsletter/widgets.ts";
import { emailStyle, renderNewsletter } from "../puck/newsletter/render.ts";
import {
  blankNewsletterDesign,
  validateDesign,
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
test("cropped article pictures render the new source in both channels", () => {
  const image = block("BodyImage", "crop", { src: "/crop.jpg", alt: "Cropped picture", crop: {
    src: "/original.jpg", x: 0, y: 0.25, width: 1, height: 0.75,
  } });
  const data = { root: { props: {} }, content: [image] };
  for (const target of ["web", "email"]) {
    const result = renderBody(data, target, "https://publication.test");
    assert.match(result.html, /\/crop\.jpg" alt="Cropped picture"/);
    assert.doesNotMatch(result.html, /original\.jpg/);
    assert.deepEqual(result.issues, []);
  }
});
test("article image links are rendered and validated in both web and email", () => {
  const image = block("BodyImage", "picture", { src: "https://publication.test/photo.jpg", alt: "Photo", href: "https://publication.test/story" });
  for (const target of ["web", "email"]) {
    const doc = { root: { props: {} }, content: [image] };
    assert.match(renderBody(doc, target).html, /<a href="https:\/\/publication\.test\/story"[^>]*><img/);
    const invalid = { ...doc, content: [{ ...image, props: { ...image.props, href: "javascript:alert(1)" } }] };
    const result = renderBody(invalid, target);
    assert.ok(result.issues.some(({ message }) => message.includes("image link URL")));
    assert.doesNotMatch(result.html, /href="javascript:/);
  }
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
const starterEmails = [...defaultNewsletterTemplates, { ...blankNewsletterDesign(), id: "blank" }];
const bodyBlocks = (nodes) => nodes.flatMap((node) => [node,
  ...["left", "right", "third", "fourth", "content"].flatMap((slot) => bodyBlocks(node.props[slot] ?? []))]);

test("headlines, text and pictures in the starter emails share one left edge", () => {
  const side = ({ style }, name) => style[`padding${name}`] ?? style.padding;
  for (const { id, body } of starterEmails) {
    const blocks = bodyBlocks(body.content);
    for (const { type, props } of blocks) {
      const indented = type === "BodyColumns" ? props.style.background === "transparent"
        : /^Body(Text|Heading|List|Image)$/.test(type) && props.style.align !== "center";
      if (indented) assert.equal(side(props, "Left"), 0, `${id}: ${props.name}`);
    }
    // A picture, its headline and the text below keep some air between them.
    for (const { props } of [{ props: body }, ...blocks]) {
      for (const items of [props.content, props.left, props.right]) items?.forEach((block, index) => {
        const next = items[index + 1];
        if (!next || ![block, next].some(({ type }) => type === "BodyHeading") || block.type === "BodyText") return;
        if (!/^Body(Heading|Image|Text|List)$/.test(next.type) || !/^Body(Heading|Image)$/.test(block.type)) return;
        const gap = side(block.props, "Bottom") + side(next.props, "Top");
        assert.ok(gap >= 12 && gap <= 16, `${id}: ${gap}px between ${block.props.name} and ${next.props.name}`);
      });
    }
  }
});

test("the ready-made picture story leaves room between the picture, headline and text", () => {
  const [, headline] = newsletterSectionTemplates.find(({ id }) => id === "picture-story").section.props.content;
  assert.deepEqual([headline.props.style.paddingTop, headline.props.style.paddingBottom], [14, 12]);
});

test("text in the starter emails is at least 12px and dark enough to read", () => {
  const luminance = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const contrast = (one, two) => {
    const [dark, light] = [luminance(one), luminance(two)].sort((a, b) => a - b);
    return (light + 0.05) / (dark + 0.05);
  };
  for (const { id, email, body } of starterEmails) {
    const { html } = prepareArticleEmail({ ...article(), body }, email, "https://publication.example", "2026-12-31", {
      publication: { name: "Garden Notes", mailingAddress: "1 Sample Street" }, unsubscribeUrl: "https://publication.example/leave",
    });
    const open = [{ size: 16, color: "#000000", backgrounds: ["#ffffff"] }];
    let checked = 0;
    for (const [token] of html.slice(html.indexOf("<body")).replace(/<!--[\s\S]*?-->/g, "").matchAll(/<[^>]+>|[^<]+/g)) {
      const now = open.at(-1);
      if (token.startsWith("</")) open.pop();
      else if (/^<(img|br|hr|meta|link)\b/.test(token)) continue;
      else if (token.startsWith("<")) {
        const style = token.match(/\sstyle="([^"]*)"/)?.[1] ?? "";
        const value = (name) => style.match(new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`))?.[1];
        const gradient = value("background-image")?.match(/#[0-9a-f]{6}/gi);
        const background = value("background-color")?.match(/^#[0-9a-f]{6}$/i);
        open.push({
          hidden: now.hidden || /display:\s*none/.test(style),
          size: parseFloat(value("font-size") ?? now.size), color: value("color") ?? now.color,
          backgrounds: gradient ?? background ?? now.backgrounds,
        });
      } else if (!now.hidden && now.size > 2 && token.replace(/&[^;]+;|[\s\u200b]/g, "")) {
        checked++;
        assert.ok(now.size >= 12, `${id}: "${token.trim()}" is ${now.size}px`);
        for (const background of now.backgrounds) {
          const ratio = contrast(now.color, background);
          assert.ok(ratio >= 4.5, `${id}: "${token.trim()}" has a contrast of ${ratio.toFixed(2)}`);
        }
      }
    }
    assert.ok(checked > 4, id);
  }
});

test("the starters' answer boxes are equally wide buttons, and the check before sending finds one without a link", () => {
  for (const id of ["aera-newsletter", "forma-newsletter"]) {
    const draft = structuredClone(starterEmails.find((starter) => starter.id === id));
    const row = bodyBlocks(draft.body.content).find(({ props }) => /choices$/.test(props.id)).props;
    const answers = [row.left, row.right, row.third].flat();
    assert.deepEqual(answers.map(({ type, props }) => [type, props.href, props.style.button.widthMode]),
      Array(3).fill(["BodyButton", "", "Fill"]), id);
    // Equal columns without a gap: a gap takes room from the middle column twice.
    assert.equal(row.style.gap, 0);
    assert.deepEqual(row.columnLayout.desktop, [33.34, 33.33, 33.33]);
    const room = answers.map(({ props: { style } }) => (style.paddingLeft ?? 0) + (style.paddingRight ?? 0));
    assert.equal(new Set(room).size, 1, id);

    const links = () => reviewEmail(draft, logoipsumSampleIssue, undefined, "https://publication.test").checks[0];
    for (const { type, props } of bodyBlocks(draft.body.content)) {
      if (type === "BodyButton" && !answers.some((answer) => answer.props === props)) props.href = "https://example.org/story";
    }
    for (const { props } of answers) {
      assert.equal(links().tone, "warning");
      assert.match(links().detail, new RegExp(props.label));
      assert.deepEqual(links().fix, { label: "Show me", blockId: props.id });
      props.href = "mailto:hello@example.org?subject=" + encodeURIComponent(props.label);
    }
    assert.equal(links().tone, "pass", id);
  }
});

test("all starters share one editable story and isolate the email sections from the website", async () => {
  const { avenueNewsletterTemplate } = await import("./avenue-newsletter.ts");
  const { aeraNewsletterTemplate } = await import("./aera-newsletter.ts");
  const { formaNewsletterTemplate } = await import("./forma-newsletter.ts");
  for (const starter of [blankNewsletterDesign(), logoipsumNewsletterTemplate,
    avenueNewsletterTemplate, aeraNewsletterTemplate, formaNewsletterTemplate]) {
    validateDesign(starter);
    const { email } = starter;
    assert.deepEqual(email.content.map((node) => node.type),
      ["EmailSection", "EmailArticleBody", "EmailSection"], starter.name);
    assert.equal(email.root.props.layoutVersion, 2);
    assert.equal(hasUnsubscribe(email.content[2].props.content), true);
    assert.doesNotMatch(JSON.stringify(email), /"type":"Email(Header|Footer)"/);
    const story = { ...article(), emailTemplate: email };
    story.body.content[0].props.html = "<p>One change in both views</p>";
    const source = library();
    source.records[0].draft = story;
    assert.ok(validLibrary(source), starter.name);
    const prepared = prepareArticleEmail(story, email, "https://publication.example", "2026-12-08", {
      publication: { name: "Test publication", mailingAddress: "123 Editorial Lane" },
      unsubscribeUrl: "https://publication.example/leave/reader",
    });
    assert.equal(prepared.subject, story.title);
    assert.equal(prepared.preheader, story.excerpt);
    assert.equal(prepared.html.match(/One change in both views/g)?.length, 1);
    assert.match(prepared.html, /123 Editorial Lane/);
    assert.match(prepared.html, /href="https:\/\/publication.example\/leave\/reader"/);
    const web = renderBody(story.body, "web").html;
    assert.match(web, /One change in both views/);
    assert.doesNotMatch(web, /123 Editorial Lane|Unsubscribe/);
  }
});

test("section templates insert independent email blocks without changing the article or moving its body", () => {
  const starter = blankNewsletterDesign();
  const ids = (node) => [node.props.id, ...["content", "left", "right", "third", "fourth"].flatMap((slot) =>
    (node.props[slot] ?? []).flatMap(ids),
  )];
  for (const preset of newsletterSectionTemplates) {
    const original = structuredClone(preset.section);
    const first = insertNewsletterSection(starter.email, preset, 1);
    const second = insertNewsletterSection(first, preset, 3);
    assert.equal(first.root, starter.email.root);
    assert.equal(first.content[2], starter.email.content[1]);
    assert.equal(second.content[2], starter.email.content[1]);
    assert.equal(second.content[1].props.name, preset.name);
    const allIds = second.content.flatMap(ids);
    assert.equal(new Set(allIds).size, allIds.length, preset.name);
    assert.deepEqual(preset.section, original);
    assert.equal(starter.email.content.length, 3);
    validateDesign({ ...starter, email: second });
    const rendered = renderNewsletter(second, {
      article: article(), baseUrl: "https://publication.example",
      publication: { name: "Test publication", mailingAddress: "123 Editorial Lane" },
    });
    assert.deepEqual(rendered.issues, [], preset.name);
    assert.equal(rendered.subject, article().title);
  }
});

test("a missing unsubscribe widget blocks email export and template saves but allows web-only publishing", () => {
  const starter = blankNewsletterDesign();
  const columns = block("EmailColumns", "columns", {
    columnLayout: { desktop: [50, 50] }, left: [], right: [],
    third: [emailWidget("EmailUnsubscribe", "hidden")],
  });
  starter.email.content[2].props.content = [columns];
  assert.equal(hasUnsubscribe(starter.email.content), false);
  assert.throws(() => validateDesign(starter), /Unsubscribe/);
  assert.throws(() => prepareArticleEmail(article(), starter.email, "https://example.com", "2026-12-08"), /Unsubscribe/);
  const source = library();
  Object.assign(source.records[0].draft, { sendEmail: false, emailTemplate: starter.email });
  assert.ok(publishArticle(source, "one").records[0].published);
  columns.props.right = [block("EmailContainer", "links", {
    content: [emailWidget("EmailUnsubscribe", "leave", {}, "Leave this list")],
  })];
  validateDesign(starter);
  const result = renderNewsletter(starter.email, { article: article() });
  assert.deepEqual(result.issues, []);
  assert.match(result.html, /href="{{unsubscribe_url}}"[^>]*>Leave this list/);
});

test("the text-only AERA header keeps its original columns, typography and credit", async () => {
  const { aeraNewsletterTemplate } = await import("./aera-newsletter.ts");
  const source = aeraNewsletterTemplate.email;
  const layout = postHeaderLayout(source);
  assert.equal(postHeaderSection(layout), source.content[0]);
  assert.equal(emailHeaderBanner(layout), undefined);
  const context = { body: aeraNewsletterTemplate.body, baseUrl: "https://publication.example" };
  const original = renderNewsletter(source, context);
  const hidden = setPostHeaderVisible(layout, false);
  assert.doesNotMatch(renderNewsletter(hidden, context).html, /Powered by/);
  assert.deepEqual(renderNewsletter(setPostHeaderVisible(hidden, true), context), original);
});

test("opening a legacy post converts its layout once and preserves the original design", () => {
  const legacy = articleEmailTemplate(template());
  const original = structuredClone(legacy);
  const migrated = postSections(legacy);
  assert.deepEqual(legacy, original);
  assert.equal(postSections(migrated), migrated);
  assert.deepEqual(migrated.content.map((node) => node.type),
    ["EmailSection", "EmailArticleBody", "EmailSection"]);
  assert.equal(hasUnsubscribe(migrated.content), true);
  const html = renderNewsletter(migrated, { article: article() }).html;
  assert.match(html, /Cloudline/);
  assert.match(html, /Publication details/);
  assert.equal(html.match(/Left content/g)?.length, 1);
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
test("Logoipsum's sample issue applies email canvas styling around its shared editable body", () => {
  const template = logoipsumNewsletterTemplate;
  const issue = logoipsumSampleIssue;
  assert.ok(issue);
  assert.equal(issue.body, template.body);
  assert.equal(issue.emailTemplate, template.email);
  const origin = "https://publication.example";
  const email = renderNewsletter(template.email, {
    article: issue, baseUrl: origin,
    publication: { name: "Logoipsum", logoUrl: "/templates/logoipsum/brand/logo-light.svg", mailingAddress: "12 Main Street" },
  });
  const web = renderBody(issue.body, "web");
  assert.deepEqual(email.issues, []);
  assert.deepEqual(web.issues, []);
  assert.deepEqual(template.email.content.map((block) => block.type), ["EmailSection", "EmailArticleBody", "EmailSection"]);
  assert.deepEqual(template.email.content[0].props.content.map((node) => node.type), ["EmailReadOnline", "EmailImage"]);
  const banner = origin + "/templates/logoipsum/newsletter/logoipsum-newsletter-banner.png";
  assert.ok(email.html.includes(banner));
  assert.doesNotMatch(web.html, /logoipsum-newsletter-banner/);
  assert.match(email.html, /href="https:\/\/publication\.example\/templates\/logoipsum\/articles\/demo-art-of-seeing-differently"[^>]*>Read online</);
  assert.ok(email.html.indexOf("Read online") < email.html.indexOf(banner));
  assert.ok(email.html.indexOf(banner) < email.html.indexOf("Good morning. Add a line here"));
  assert.match(email.html, /<table class="email-frame"[^>]*bgcolor="#F6F2F1"/);
  assert.match(email.html, /border:1px solid #DFD0CC/);
  assert.equal(template.email.content[1].props.style.background, "transparent");
  assert.deepEqual(template.body.content.map((block) => block.props.name), [
    "Today’s brief", "Workplace", "Partner feature", "Technology", "Quick Hits",
    "Reader tip of the week", "Trending tools", "Everything else today", "Highlights from the week",
  ]);
  assert.doesNotMatch(email.html, /<h1|>Advertise<|>Signup</);
  assert.match(email.html, /bgcolor="#3B1716" style="[^"]*background-color:#3B1716;background-image:linear-gradient\(135deg, #3B1716, #742D2C\);/);
  assert.ok(web.html.includes("background-image:linear-gradient(135deg, #3B1716, #742D2C)"));
  assert.match(email.html, /background-color:transparent;[^"]*color:#FFFFFF;text-align:center;[^>]*>.*?Quick Hits/);
  assert.match(email.html, /logo-light\.svg" alt="Logoipsum"/); // the footer shows the publication's own logo
  assert.match(email.html, /email-footer-inset[^]*linear-gradient\(135deg, #3B1716, #742D2C\)[^]*<table role="presentation" align="center"[^]*instagram-light\.png[^]*12 Main Street[^]*{{unsubscribe_url}}/);
  const imagesIn = (blocks) => blocks.flatMap((block) =>
    block.type === "BodyContainer" ? imagesIn(block.props.content) : block.type === "BodyImage" ? [block] : [],
  );
  const images = imagesIn(issue.body.content);
  assert.equal(images.length, 4);
  for (const { props } of images) {
    assert.ok(web.html.includes(`src="${templateWebImage(props.src)}"`));
    assert.ok(email.html.includes(`src="${origin}${props.src}"`));
  }

  const record = newRecord("logoipsum-copy");
  const started = createPostFromTemplate(library(), record, template, "default:" + template.id);
  assert.equal(started.records.length, 2);
  const draft = started.records[1].draft;
  assert.equal(draft.templateName, template.name);
  draft.body.content[0].props.content[0].props.content[0].props.html = "<p>My edited opening</p>";
  assert.ok(renderBody(draft.body, "web").html.includes("My edited opening"));
  assert.ok(renderNewsletter(draft.emailTemplate, { article: draft, baseUrl: origin }).html.includes("My edited opening"));
  assert.ok(!renderBody(template.body, "web").html.includes("My edited opening"));
  assert.doesNotMatch(renderNewsletter(draft.emailTemplate, { article: draft, baseUrl: origin }).html, />Read online<\/a>/);

  const fallback = structuredClone(issue.body);
  const gradient = fallback.content.find((block) => block.props.id === "logoipsum-issue-quick-hits").props.content[0];
  gradient.props.style.gradientTo = "invalid;position:absolute";
  const solid = renderBody(fallback, "email", origin);
  assert.match(solid.html, /background-color:#3B1716;[^>]*>[^]*Quick Hits/);
  assert.doesNotMatch(solid.html, /linear-gradient|position:absolute/);
});

test("post dividers keep their label typography, line settings and four padding sides in both views", () => {
  const style = { ...defaultBodyStyle, dividerStyle: "dashed", dividerWidth: 65, borderWidth: 3,
    borderColor: "#173052", font: "Georgia", fontStyle: "italic", fontWeight: 700,
    fontSize: 14, color: "#123456", background: "#EFF7FF",
    paddingTop: 30, paddingRight: 12, paddingBottom: 0, paddingLeft: 24 };
  const item = block("BodyDivider", "rule", { label: "News & notes", style });
  const draft = { root: { props: {} }, content: [item] };
  const saved = JSON.parse(JSON.stringify(draft));
  for (const view of ["web", "email"]) {
    const rendered = renderBody(saved, view);
    assert.deepEqual(rendered.issues, []);
    assert.match(rendered.html, /padding:30px 12px 0px 24px;background-color:#EFF7FF;/);
    assert.match(rendered.html, /align="center" width="65%" style="width:65%;margin:0 auto;"/);
    assert.equal(rendered.html.match(/border-top:3px dashed #173052;/g)?.length, 2);
    assert.match(rendered.html, /font-family:Georgia,serif;font-style:italic;font-size:14px;[^"]*color:#123456;[^"]*font-weight:700;[^"]*">News &amp; notes/);
    saved.content[0].props.label = "";
    assert.match(renderBody(saved, view).html, /border-top:3px dashed #173052;margin:0 auto;width:65%;/);
    saved.content[0].props.label = item.props.label;
  }
  assert.deepEqual(saved, draft);
});

test("article blocks with one padding number keep their HTML, and four sides work on the web and in email", () => {
  const image = (style) => block("BodyImage", "photo", { src: "https://example.com/a.jpg", alt: "", style: { ...defaultBodyStyle, ...style } });
  const render = (style, view) => renderBody({ root: { props: {} }, content: [image(style)] }, view).html;
  assert.match(render({ padding: 16 }, "web"), /^<div style="padding:16px;background-color:/);
  assert.match(render({ padding: 16, borderWidth: 2 }, "email"), /<td style="padding:16px;[^>]*><img [^>]*width="516"/);

  const sides = { padding: 16, paddingLinked: false, paddingTop: 4, paddingRight: 40, paddingLeft: 10 };
  assert.match(render(sides, "web"), /^<div style="padding:4px 40px 16px 10px;background-color:/);
  assert.match(render({ ...sides, borderWidth: 2 }, "email"), /<td style="padding:4px 40px 16px 10px;[^>]*><img [^>]*width="498"/);
  const rem = { paddingUnit: "rem", padding: 1, paddingLeft: 2 };
  assert.match(render(rem, "email"), /padding:16px 16px 16px 32px;padding:1rem 1rem 1rem 2rem;[^>]*><img [^>]*width="504"/);
  assert.match(render({ padding: 16, paddingTop: 900, paddingLeft: -5 }, "web"), /padding:80px 16px 16px 0px;/);

  const nested = block("BodyContainer", "box", { style: { ...defaultBodyStyle, ...sides, padding: 0, paddingTop: 0 }, content: [image({ padding: 0 })] });
  assert.match(renderBody({ root: { props: {} }, content: [nested] }, "email").html, /width="502"/);
});

test("Avenue shares its editable dividers and serif headings across email and web", async () => {
  const { avenueNewsletterTemplate: template } = await import("./avenue-newsletter.ts");
  const origin = "https://publication.example";
  const issue = {
    ...logoipsumSampleIssue,
    body: template.body,
    publicHref: "/articles/avenue-sample",
    emailSubject: template.email.root.props.subject,
    emailPreheader: template.email.root.props.preheader,
  };
  const email = renderNewsletter(template.email, {
    article: issue, baseUrl: origin, publication: { name: "Avenue", mailingAddress: "12 Main Street" },
  });
  const web = renderBody(template.body, "web");
  assert.deepEqual(email.issues, []);
  assert.deepEqual(web.issues, []);
  assert.ok(email.html.indexOf("Read online") < email.html.indexOf("/avenue/masthead.png"));
  assert.equal((email.html.match(/overflow-wrap:break-word;">•\u00a0•\u00a0•<\/td>/g) ?? []).length, 3);
  assert.equal((web.html.match(/overflow-wrap:break-word;">•\u00a0•\u00a0•<\/td>/g) ?? []).length, 3);
  for (const html of [email.html, web.html]) {
    assert.match(html, /font-family:Georgia,serif;font-style:italic;[^>]*>.*Your first story headline goes here/);
    assert.match(html, /bgcolor="#D7C7BC"/);
  }
  assert.match(email.html, /12 Main Street/);
  assert.match(email.html, /{{unsubscribe_url}}/);

  const draft = structuredClone(template.body);
  const divider = draft.content.find((block) => block.type === "BodyDivider");
  divider.props.label = "<strong>A note</strong>";
  assert.match(renderBody(draft, "web").html, /&lt;strong&gt;A note&lt;\/strong&gt;/);
  divider.props.label = "";
  assert.match(renderBody(draft, "email", origin).html, /<hr style="border:0;border-top:1px solid #D7C7BC;/);
});

test("custom column widths preserve the row total and Aera renders its third slot", async () => {
  const { addColumnWidth, equalColumnWidths, removeColumnWidth, resizeColumn } =
    await import("../puck/shared/columns.ts");
  const { aeraNewsletterTemplate } = await import("./aera-newsletter.ts");
  assert.deepEqual(resizeColumn(equalColumnWidths(3), 0, 25), [25, 37.5, 37.5]);
  assert.deepEqual(removeColumnWidth([20, 30, 50], 1), [28.57, 71.43]);
  for (const widths of [addColumnWidth([20, 80]), resizeColumn([20, 30, 50], 1, 100)]) {
    assert.equal(widths.reduce((total, width) => total + Math.round(width * 100), 0), 10000);
    assert.ok(widths.every((width) => width >= 1));
  }
  const template = aeraNewsletterTemplate;
  const web = renderBody(template.body, "web");
  const email = renderNewsletter(template.email, {
    body: template.body, baseUrl: "https://publication.example", publication: { name: "AERA" },
  });
  assert.deepEqual(web.issues, []);
  assert.deepEqual(email.issues, []);
  assert.ok(web.html.includes("--column-tracks:minmax(0,20fr) minmax(0,80fr)"));
  assert.ok(web.html.includes("--column-tracks-mobile:minmax(0,100fr)"));
  assert.match(email.html, /width="20%" valign="top"/);
  assert.match(email.html, /width="33\.34%" valign="top"/);
  for (const photo of ["chrome-sculpture", "cultural-portrait", "glass-tower"]) {
    assert.ok(web.html.includes(`/template-images/aera/${photo}.webp`));
    assert.ok(email.html.includes(`/templates/aera/${photo}.png`));
  }
  assert.match(email.html, /Powered by<br \/>Publinn/);
  assert.match(email.html, /{{unsubscribe_url}}/);
  assert.doesNotMatch(email.html, /Forward this email|Advertise with us|Change settings/);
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
  assert.throws(() => publishArticle(invalid, "two"), /Article Content/);
});

test("published post images retain responsive web styling and a separate email width", () => {
  const source = library();
  const image = block("BodyImage", "styled-picture", {
    src: "/crop.jpg",
    alt: "A cropped picture",
    href: "https://publication.example/story",
    emailWidth: 280,
    style: { ...defaultBodyStyle, radius: 14, align: "right", padding: 8, borderWidth: 2, borderColor: "#123456" },
    webFrame: {
      width: 640,
      height: 360,
      fit: "Contain",
      opacity: 80,
      shadow: "Soft",
      responsive: { tablet: { width: 480 }, mobile: { width: 0, height: 0 } },
    },
  });
  source.records[0].draft.body.content.push(image);
  const published = publishArticle(source, "one", "https://publication.example").records[0].published;
  const web = renderBody(published.body, "web");
  assert.deepEqual(web.issues, []);
  assert.match(web.html, /border:2px solid #123456;border-radius:14px/);
  assert.match(web.html, /<img src="\/crop\.jpg" alt="A cropped picture" class="post-image-frame"/);
  assert.match(web.html, /--post-image-desktop-width:640px;--post-image-desktop-height:360px;--post-image-desktop-object-fit:contain;--post-image-desktop-opacity:0\.8/);
  assert.match(web.html, /--post-image-tablet-width:480px;--post-image-tablet-height:360px/);
  assert.match(web.html, /--post-image-mobile-width:100%;--post-image-mobile-height:auto/);
  assert.match(web.html, /width:var\(--post-image-width, var\(--post-image-desktop-width\)\)/);
  assert.doesNotMatch(web.html, /280px/);

  const email = renderNewsletter(articleEmailTemplate(template()), {
    article: published,
    baseUrl: "https://publication.example",
  });
  assert.deepEqual(email.issues, []);
  assert.match(email.html, /border:2px solid #123456;border-radius:14px/);
  assert.match(email.html, /<table role="presentation" width="280" align="right"/);
  assert.match(email.html, /<a href="https:\/\/publication\.example\/story"[^>]*><img src="https:\/\/publication\.example\/crop\.jpg" alt="A cropped picture" width="280" style="display:block;width:100%;height:auto;border-radius:14px;/);
  assert.doesNotMatch(email.html, /post-image-frame|--post-image-|object-fit:contain/);
});

test("the post first-name field previews the sample, exports the fallback, and stays with its original block", () => {
  const html = '<p>Hello <strong><budgetly-first-name data-owner="greeting" data-fallback="friend &amp; neighbor">dear reader</budgetly-first-name></strong>!</p>';
  const greeting = block("BodyText", "greeting", { html });
  const duplicate = block("BodyText", "greeting-copy", { html });
  const source = { ...article(), body: { root: { props: {} }, content: [greeting, duplicate] } };
  const templateData = articleEmailTemplate(template());
  assert.equal(postHasFirstName(source.body, templateData), true);
  assert.equal(postHasFirstName({ ...source.body, content: [duplicate] }, templateData), false);

  const publishedBody = renderBody(source.body, "web").html;
  const delivered = prepareArticleEmail(source, templateData, "https://publication.example", source.publishedAt).html;
  for (const output of [publishedBody, delivered]) {
    assert.match(output, /Hello <strong>friend &amp; neighbor<\/strong>!/);
    assert.match(output, /Hello <strong>dear reader<\/strong>!/);
    assert.doesNotMatch(output, /budgetly-first-name|data-fallback/);
  }
  const preview = renderNewsletter(templateData, { article: source, firstName: "Sara <reader>" }).html;
  assert.match(preview, /Hello <strong>Sara &lt;reader&gt;<\/strong>!/);
  assert.doesNotMatch(preview, /friend &amp; neighbor/);
  assert.match(renderRichText(html, { blockId: "greeting", canvas: true }), /<budgetly-first-name data-owner="greeting"/);
  const headingBody = { ...source.body, content: [block("BodyHeading", "greeting", { level: "h2", html })] };
  assert.match(renderBody(headingBody, "web").html, /<h2[^>]*>Hello <strong>friend &amp; neighbor<\/strong>!<\/h2>/);
  for (const type of ["EmailHeading", "EmailText"]) {
    const layout = { ...templateData, content: [
      { type, props: { id: "greeting", name: "Greeting", text: "Hello dear reader!", inlineContent: { html }, style: emailStyle() } },
      ...templateData.content,
    ] };
    const result = renderNewsletter(layout, { article: { ...source, body: body() }, firstName: "Sara" });
    assert.deepEqual(result.issues, []);
    assert.match(result.html, /Hello <strong>Sara<\/strong>!/);
  }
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
test("newsletter import keeps bold copy, nested columns and divider styling editable", () => {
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
  source.content.splice(3, 0, block("EmailDivider", "old-divider", {
    style: emailStyle({ dividerWidth: 60, dividerStyle: "dotted", borderColor: "#123456",
      borderWidth: 2, padding: 0, paddingTop: 15, paddingLeft: 6 }),
  }));
  const converted = newsletterBody(source);
  assert.ok(converted.content[0].props.html.includes("<strong>Example story to replace</strong>"));
  assert.equal(converted.content[1].type, "BodyColumns");
  assert.ok(converted.content[1].props.left[0].props.html.includes("Left story"));
  assert.equal(converted.content[2].type, "BodyDivider");
  assert.match(renderBody(converted, "web").html, /padding:15px 0px 0px 6px;[^"]*"><hr style="border:0;border-top:2px dotted #123456;margin:0 auto;width:60%;/);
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
  assert.ok(email.html.includes("<title>A shared story</title>"));
  assert.match(email.html, /mso-hide:all;">Demo<\/div>/);
  assert.doesNotMatch(email.html, /Your weekly story|Read on<\/div>/);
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
test("post emails use the latest title and excerpt even with legacy or template overrides", () => {
  const layout = articleEmailTemplate(template());
  const source = { ...article(), title: "Tom & Ana", excerpt: "A <new> idea & more" };
  const preview = renderNewsletter(layout, { article: source });
  assert.equal(preview.subject, source.title);
  assert.equal(preview.preheader, source.excerpt);
  assert.match(preview.html, /<title>Tom &amp; Ana<\/title>/);
  assert.match(preview.html, /mso-hide:all;">A &lt;new&gt; idea &amp; more<\/div>/);

  const draft = updateArticleDraft(library(), source.id, { ...source, title: "Revised", excerpt: "" });
  const edited = draft.records[0].draft;
  assert.equal(edited.emailSubject, "Revised");
  assert.equal(edited.emailPreheader, "");
  const cleared = renderNewsletter(layout, { article: { ...source, excerpt: "" } });
  assert.equal(cleared.preheader, "");
  assert.match(cleared.html, /mso-hide:all;"><\/div>/);

  const published = publishArticle(library(), "one").records[0].published;
  assert.equal(published.emailSubject, published.title);
  assert.equal(published.emailPreheader, published.excerpt);
  const sample = renderNewsletter(layout, { article: source, templatePreview: true });
  assert.equal(sample.subject, source.emailSubject);
  assert.equal(sample.preheader, source.emailPreheader);
  const welcome = renderNewsletter(layout, { body: source.body });
  assert.equal(welcome.subject, layout.root.props.subject);
  assert.equal(welcome.preheader, layout.root.props.preheader);
});

// The inbox subject and hidden preheader precede the visible email layout.
const visibleEmail = (html) => html.slice(html.indexOf("<table"));

test("custom inbox text persists independently of the post title and excerpt", () => {
  const source = library();
  const original = source.records[0].draft;
  const emailTemplate = blankNewsletterDesign().email;
  Object.assign(emailTemplate.root.props, { subjectOverride: "An inbox-only subject", preheaderOverride: "" });
  const edited = updateArticleDraft(source, source.records[0].id, {
    ...original, emailTemplate, title: "New web title", excerpt: "New web excerpt",
  }).records[0].draft;
  const reloaded = JSON.parse(JSON.stringify(edited));
  assert.equal(reloaded.emailSubject, "An inbox-only subject");
  assert.equal(reloaded.emailPreheader, "");
  assert.deepEqual(postChanges(original, edited, new Set()).emailLayout, emailTemplate);
  const snapshot = prepareArticleEmail(reloaded, emailTemplate, "https://publication.example", "2026-12-08");
  assert.equal(snapshot.subject, "An inbox-only subject");
  assert.equal(snapshot.preheader, "");
  assert.match(snapshot.html, /<title>An inbox-only subject<\/title>/);
  const reset = withoutPostEnvelope(emailTemplate);
  const automatic = renderNewsletter(reset, { article: edited });
  assert.equal(automatic.subject, "New web title");
  assert.equal(automatic.preheader, "New web excerpt");
  assert.equal(emailTemplate.root.props.subjectOverride, "An inbox-only subject");
});

test("email-wide style affects templates and shared story output while preserving block overrides and web rendering", () => {
  const source = article();
  source.body = { root: { props: {} }, content: [
    { type: "BodyHeading", props: { id: "heading", html: "A themed headline", level: "h2", style: { color: "#243247" } } },
    { type: "BodyText", props: { id: "paragraph", html: '<p>Body with <a href="https://example.com">a link</a></p>', style: { color: "#243247" } } },
    { type: "BodyText", props: { id: "custom", html: "Custom type", style: { font: "Georgia", color: "#A12050" } } },
  ] };
  const email = blankNewsletterDesign().email;
  email.content[0].props.content.push({
    type: "EmailText", props: { id: "custom-font", text: "Email override", style: emailStyle({ font: "Arial", useEmailFont: false }) },
  });
  const appearance = {
    colors: [
      { source: "#FFFFFF", value: "#FFF4DB" },
      { source: "#243247", value: "#581631" },
      { source: "#2370D5", value: "#23553A" },
    ],
    headingFont: "Outfit",
    bodyFont: "Verdana",
  };
  email.root.props.emailAppearance = appearance;
  const original = structuredClone(email);
  const themed = renderNewsletter(email, { article: source }).html;
  assert.match(themed, /font-family:Outfit, Arial, sans-serif;[^>]*>A themed headline|font-family:Outfit, Arial, sans-serif;[^>]*><h2[^>]*>A themed headline/);
  assert.match(themed, /font-family:Verdana, sans-serif;[^>]*color:#581631/);
  assert.match(themed, /background-color:#FFF4DB/);
  assert.match(themed, /style="color:#23553A;text-decoration:underline;">a link/);
  assert.match(themed, /font-family:Georgia,serif;[^>]*color:#A12050/);
  assert.match(themed, /font-family:Arial, sans-serif;[^>]*>Email override/);
  assert.match(themed, /fonts.googleapis.com\/css2\?family=Outfit/);
  assert.deepEqual(email, original);
  assert.deepEqual(renderBody(source.body, "web", undefined, undefined, undefined, false, undefined,
    { emailAppearance: appearance }), renderBody(source.body, "web"));
});

test("email metadata moves to one header and keeps legacy visibility and the shared body", () => {
  const source = {
    ...article(),
    excerpt: "A <useful> preview",
    categoryNames: ["Ideas", "Guides"],
    publicationDate: "2026-12-08",
    publicHref: "https://example.mailbudget.app/articles/shared-story",
  };
  const email = articleEmailTemplate(template());
  const story = email.content.find((item) => item.type === "EmailArticleBody");
  story.props.showTitle = false;
  story.props.showMeta = false;
  const before = structuredClone(email);
  const legacy = renderNewsletter(email, { article: source }).html;
  assert.doesNotMatch(visibleEmail(legacy), /A shared story|Demo author/);
  assert.match(legacy, /Left content/);
  assert.deepEqual(email, before);

  email.root.props.articleHeader = {
    title: true, subtitle: true, categories: true, authors: true, date: true,
    readingTime: true, cover: true, readOnline: true,
  };
  const { html, issues } = renderNewsletter(email, { article: source, baseUrl: "https://example.com" });
  assert.deepEqual(issues, []);
  const visible = visibleEmail(html);
  assert.equal((visible.match(/A shared story/g) ?? []).length, 1);
  assert.ok(visible.indexOf("A shared story") < visible.indexOf("Left content"));
  assert.match(visible, /A &lt;useful&gt; preview/);
  assert.match(html.replace(/<[^>]+>/g, ""), /Demo author \| Dec 8, 2026 · 3 min read/);
  assert.doesNotMatch(html, /Ideas, Guides/);
  assert.match(html, /https:\/\/example\.mailbudget\.app\/articles\/shared-story/);
  assert.doesNotMatch(html, /<img /);
  assert.doesNotMatch(renderBody(source.body, "web").html, /A &lt;useful&gt; preview/);
});
test("email header fields keep separate styles when toggled and leave the shared body alone", () => {
  const source = { ...article(), excerpt: "An individual subtitle" };
  const email = articleEmailTemplate(template());
  email.root.props.articleHeader = { subtitle: true, readingTime: false };
  email.root.props.articleHeaderStyles = {
    title: { font: "Georgia", fontSize: 34, color: "#123456" },
    subtitle: { font: "Verdana", fontSize: 19 },
    authors: { weight: "Regular", color: "#775544" },
  };
  const render = () => renderNewsletter(email, { article: source }).html;
  const before = render();
  assert.match(before, /<h1 style="[^"]*font-family:Georgia, serif;font-size:34px;[^"]*color:#123456;[^"]*">A shared story/);
  assert.match(before, /font-family:Verdana, sans-serif;font-size:19px;[^"]*">An individual subtitle/);
  assert.match(before, /color:#775544;[^"]*">.*?Demo author/);
  assert.doesNotMatch(before, /3 min read/);

  email.root.props.articleHeader.subtitle = false;
  assert.doesNotMatch(visibleEmail(render()), /An individual subtitle/);
  assert.equal(email.root.props.articleHeaderStyles.subtitle.fontSize, 19);
  email.root.props.articleHeader.subtitle = true;
  assert.equal(render(), before);
  assert.doesNotMatch(renderBody(source.body, "web").html, /#123456|font-size:34px/);
});
test("an email header image overrides the legacy cover without changing the web article", () => {
  const email = articleEmailTemplate(template());
  const source = { ...article(), image: "/web-cover.png" };
  const render = () => renderNewsletter(email, { article: source, baseUrl: "https://example.com" }).html;
  email.root.props.articleHeader = { cover: true };
  assert.match(render(), /web-cover\.png/);
  email.root.props.articleHeaderImage = { src: "/banner.jpg", alt: "A & B" };
  email.root.props.articleHeaderStyles = { cover: { width: 240, radius: 12 } };
  assert.match(render(), /banner\.jpg" alt="A &amp; B" width="240"[^>]+border-radius:12px/);
  assert.doesNotMatch(render(), /web-cover\.png/);
  assert.equal(source.image, "/web-cover.png");
  email.root.props.articleHeader.cover = false;
  assert.doesNotMatch(render(), /banner\.jpg/);
  email.root.props.articleHeader.cover = true;
  assert.match(render(), /banner\.jpg/);
});

test("the shared body renders list and heading semantics with channel-specific video", () => {
  const id = "dQw4w9WgXcQ";
  const content = [
    block("BodyList", "list", { html: "<ul><li><p>First item</p></li></ul>" }),
    ...["h1", "h2", "h3", "h4", "h5", "h6"].map((level) =>
      block("BodyHeading", level, { level, html: "Section heading" })),
    block("BodyVideo", "video", { url: "https://youtu.be/" + id, thumbnail: "/still.jpg", title: "Video & story" }),
  ];
  const body = { root: { props: {} }, content };
  assert.ok(validBody(body));
  const web = renderBody(body, "web");
  const email = renderBody(body, "email", "https://example.com");
  assert.deepEqual(web.issues, []);
  assert.deepEqual(email.issues, []);
  for (const result of [web, email]) {
    assert.match(result.html, /<ul[^>]*><li><p[^>]*>First item/);
    for (const level of ["h1", "h2", "h3", "h4", "h5", "h6"]) assert.ok(result.html.includes(`</${level}>`));
  }
  assert.match(web.html, /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ" title="Video &amp; story"/);
  assert.match(email.html, /href="https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ"[^>]*><img src="https:\/\/example\.com\/still\.jpg"/);
  assert.doesNotMatch(email.html, /<iframe/);
  content.at(-1).props.thumbnail = "";
  assert.match(renderBody(body, "email").html, /i\.ytimg\.com/);
  content.at(-1).props.url = "https://example.com/watch?v=" + id;
  assert.equal(renderBody(body, "web").issues.length, 1);
  assert.doesNotMatch(renderBody(body, "web").html, /<iframe/);
});

test("welcome layouts render without an article and safely personalize a mobile preview", () => {
  const publication = { name: "Welcome & Co", mailingAddress: "1 Test Street" };
  const context = { publication, baseUrl: "https://example.com", personalize: welcomePersonalization("Sara <help>") };
  for (const key of ["logoipsum", "editorial"]) {
    const draft = createWelcomeDesign(key, publication.name);
    const before = structuredClone(draft);
    const { html, issues } = renderNewsletter(draft.email, { ...context, body: draft.body });
    assert.deepEqual(issues, []);
    assert.match(html, /Sara &lt;help&gt;/);
    assert.match(html, /Welcome &amp; Co/);
    assert.match(html, /1 Test Street/);
    assert.match(html, /Publinn/);
    assert.match(html, /{{unsubscribe_url}}/);
    assert.match(html, /max-width:600px/);
    assert.match(html, /max-width:620px/);
    assert.doesNotMatch(html, /{{first_name}}|display:grid|position:absolute/);
    assert.deepEqual(draft, before);
  }
  const logoipsum = createWelcomeDesign("logoipsum", publication.name);
  const { html } = renderNewsletter(logoipsum.email, { ...context, body: logoipsum.body, personalize: welcomePersonalization() });
  assert.match(html, /Hi there,/);
  assert.match(html, /logoipsum-welcome-banner\.png/);
  assert.match(html, /Make sure you don’t miss us/);
  assert.match(html, /logoipsum-welcome-inbox-placeholder\.png/);
  assert.match(html, /logoipsum-welcome-contacts\.gif/);
  const settings = { enabled: false, subject: "", body: "", design: null, revision: 0 };
  assert.deepEqual(welcomeStarters.map(({ id }) => id), ["logoipsum", "editorial"]);
  assert.equal(openWelcomeDesign(settings, publication.name), null);
  assert.equal(openWelcomeDesign(settings, publication.name, "blank"), null);
  assert.equal(openWelcomeDesign(settings, publication.name, "logoipsum").starter, "logoipsum");
});

test("a welcome header renders its image only and stays empty after removal", () => {
  const design = createWelcomeDesign("logoipsum", "Sample publication");
  design.email.content[0].props.text = "Old masthead text";
  const preview = () => renderNewsletter(design.email, { body: design.body, baseUrl: "https://example.com" });
  const banner = preview();
  assert.match(banner.html, /<img src="https:\/\/example\.com\/templates\/logoipsum\/newsletter\/logoipsum-welcome-banner\.png" alt="Welcome! Good Reads Start Here\." width="584"/);
  assert.doesNotMatch(banner.html, /Old masthead text|<h1|<p[^>]*>Welcome!/);

  design.email.root.props.articleHeaderImage = { src: "https://example.com/custom.png", alt: "Custom banner" };
  design.email.root.props.articleHeaderStyles.cover = { width: 300, radius: 18, align: "right" };
  const replaced = preview().html;
  assert.match(replaced, /custom\.png" alt="Custom banner" width="300"/);
  assert.match(replaced, /border-radius:18px;margin:0 0 0 auto/);

  design.email.root.props.articleHeaderImage = { src: "", alt: "" };
  const removed = preview();
  assert.deepEqual(removed.issues, []);
  assert.doesNotMatch(removed.html, /logoipsum-welcome-banner\.png|custom\.png|Old masthead text|Choose an image URL/);
  assert.match(removed.html, /Make sure you don’t miss us/);
});

test("the Editorial starter exports the Avenue letter with inline italics and centered social links", () => {
  const design = createWelcomeDesign("editorial", "Avenue");
  const { html, issues } = renderNewsletter(design.email, {
    body: design.body,
    baseUrl: "https://example.test",
    publication: { name: "Avenue", logoUrl: "/logo.png", mailingAddress: "12 Main Street" },
    personalize: welcomePersonalization("Sara"),
  });
  assert.deepEqual(issues, []);
  assert.match(html, /<em>Welcome<\/em> to<br>the unexpected/);
  assert.match(html, /<em>Dear Sara,<\/em>/);
  assert.match(html, /<em>miss us<\/em>/);
  assert.match(html, /editorial-inbox-placeholder\.png/);
  assert.match(html, /logoipsum-welcome-contacts\.gif/);
  assert.match(html, /logo\.png[^]*<table role="presentation" align="center"[^]*>Instagram<\/a>[^]*12 Main Street/);
  assert.doesNotMatch(html, /\/templates\/email\/social\//);

  const saved = structuredClone(design);
  const headline = saved.email.content.find((block) => block.props.id === "welcome-editorial-headline");
  headline.props.text = "My existing headline";
  delete headline.props.inlineContent;
  const settings = { enabled: true, subject: saved.email.root.props.subject, body: "", design: saved, revision: 1 };
  assert.deepEqual(openWelcomeDesign(settings, "Avenue"), saved);
});

test("existing Logoipsum starters inherit the footer inset and keep explicit user spacing", () => {
  const design = createWelcomeDesign("logoipsum", "Sample publication");
  const footer = design.email.content.find((block) => block.type === "EmailFooter");
  assert.equal(footer.props.style.footerInset, 8);
  delete footer.props.style.footerInset;
  footer.props.text = "My saved footer copy";
  const settings = { enabled: false, subject: "Saved subject", body: "", design, revision: 1 };
  const openFooter = () => openWelcomeDesign(settings, "Sample publication").email.content.find(
    (block) => block.props.id === footer.props.id,
  );
  assert.equal(openFooter().props.style.footerInset, 8);
  assert.equal(openFooter().props.text, "My saved footer copy");
  assert.equal(footer.props.style.footerInset, undefined);
  footer.props.style.footerInset = 0;
  assert.equal(openFooter().props.style.footerInset, 0);
});

test("an existing plain-text welcome message opens as editable blocks without changing its settings", () => {
  const legacy = { enabled: true, subject: "Old subject", body: "Hi & thanks!\n\nSecond paragraph.", design: null, revision: 3 };
  const initial = openWelcomeDesign(legacy, "Publication");
  assert.equal(initial.email.root.props.subject, legacy.subject);
  assert.match(initial.body.content[0].props.html, /Hi &amp; thanks!<\/p><p>Second paragraph/);
  assert.equal(legacy.body, "Hi & thanks!\n\nSecond paragraph.");
  assert.equal(openWelcomeDesign(legacy, "Publication", "editorial").starter, "editorial");
  assert.equal(legacy.design, null);
  assert.deepEqual(openWelcomeDesign({ ...legacy, design: initial }, "Publication"), initial);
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
test("formatted article headings preserve their level and inline markup across both views", () => {
  const data = { root: { props: {} }, content: [
    block("BodyHeading", "lead", { level: "h4", html: '<p>A <a href="/story"><u><s>linked</s></u></a> title</p>' }),
  ] };
  for (const target of ["web", "email"]) {
    const { html } = renderBody(data, target, "https://example.org");
    assert.match(html, /<h4 [^>]*>A <a [^>]*><u><s>linked<\/s><\/u><\/a> title<\/h4>/);
    assert.ok(html.includes(target === "email" ? 'href="https://example.org/story"' : 'href="/story"'));
  }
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
  assert.equal(normalized.fontSize, 16);
});
test("shared typography uses heading-level defaults and retains block-specific font sizes", () => {
  const source = { root: { props: {} }, content: [
    block("BodyText", "text", { html: "<p>Default text</p>", style: {} }),
    block("BodyText", "custom-text", { html: "<p>Custom text</p>", style: { fontSize: 21 } }),
    ...Object.keys(BODY_HEADING_SIZES).map((level) =>
      block("BodyHeading", level, { level, html: level, style: {} })),
    block("BodyHeading", "custom-heading", { level: "h2", html: "Custom heading", style: { fontSize: 28 } }),
  ] };
  const before = structuredClone(source);

  for (const channel of ["email", "web"]) {
    const { html } = renderBody(source, channel);
    assert.match(html, /font-size:16px;[^>]*><p[^>]*>Default text/);
    assert.match(html, /font-size:21px;[^>]*><p[^>]*>Custom text/);
    for (const [level, size] of Object.entries(BODY_HEADING_SIZES)) {
      assert.match(html, new RegExp(`font-size:${size}px;[^>]*><${level}[^>]*>${level}</${level}>`));
    }
    assert.match(html, /font-size:28px;[^>]*><h2[^>]*>Custom heading/);
  }
  assert.deepEqual(source, before);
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
  assert.equal(snapshot.subject, "A shared story");
  assert.equal(snapshot.preheader, "Demo");
  assert.equal(snapshot.article.emailSubject, snapshot.subject);
  assert.equal(snapshot.article.emailPreheader, snapshot.preheader);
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
    emailSubject: "Outdated subject",
    emailPreheader: "Outdated preview",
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
  assert.equal(saved.emailSubject, post.title);
  assert.equal(saved.emailPreheader, post.excerpt);
  assert.equal(saved.image, "");
  assert.equal(saved.readingMinutes, 3);
  assert.equal(saved.status, "draft");
  assert.deepEqual(postChanges(saved, structuredClone(saved), new Set(["a1"])), {});

  // Who can read it is saved as the API's "audience", and never touches who gets the email.
  assert.equal(saved.webAccess, "EVERYONE");
  assert.equal(toArticle({ ...post, audience: "PAID" }).webAccess, "PAID");
  assert.deepEqual(postChanges(saved, { ...saved, webAccess: "FREE" }, new Set(["a1"])), { audience: "FREE" });

  const edited = {
    ...saved,
    title: "Hello again",
    excerpt: "New preview",
    emailSubject: "Ignored",
    emailPreheader: "Ignored",
    image: "  ",
    sendEmail: true,
    body: { root: { props: {} }, content: [{ type: "BodyDivider", props: { id: "d" } }] },
    authorIds: ["a1", "local-author"],
  };
  // The unknown local author isn't sent, so the API never sees an id it doesn't have.
  assert.deepEqual(postChanges(saved, edited, new Set(["a1"])), {
    title: "Hello again",
    excerpt: "New preview",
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

test("ordered categories save by id and drive the email header without changing the shared body", () => {
  const legacy = article();
  const ideas = { id: "ideas", name: "Ideas" };
  const design = { id: "design", name: "Design" };
  const first = withPostCategory(legacy, ideas, true);
  const both = withPostCategory(first, design, true);
  assert.equal(both.category, "Ideas");
  assert.equal(both.body, legacy.body);
  assert.equal(withPostCategory(both, ideas, true), both);
  assert.deepEqual(postChanges(legacy, both, new Set()), { categoryIds: ["ideas", "design"] });
  assert.deepEqual(postChanges(both, { ...both, title: "Title update" }, new Set()), {
    title: "Title update",
  });
  const { categories, ...olderDraft } = both;
  assert.deepEqual(categories, [ideas, design]);
  const layout = blankNewsletterDesign().email;
  layout.content[0].props.content.push(emailWidget("EmailCategories", "categories"));
  assert.match(renderNewsletter(layout, { article: both }).html, /Ideas, Design/);
  assert.deepEqual(postChanges(both, olderDraft, new Set()), {});
  const one = withPostCategory(both, ideas, false);
  const none = withPostCategory(one, design, false);
  assert.equal(one.category, "Design");
  assert.equal(none.category, "");
  assert.deepEqual(postChanges(one, none, new Set()), { categoryIds: [] });

  const email = articleEmailTemplate(template());
  email.root.props.articleHeader = { categories: true };
  const html = (draft) => renderNewsletter(email, { article: draft }).html;
  assert.doesNotMatch(html(both), /Ideas|Design/);
  assert.doesNotMatch(html(none), /Ideas|Design/);
  assert.deepEqual(both.categories, [ideas, design]);

  const full = Array.from({ length: MAX_POST_CATEGORIES }, (_, i) => ({
    id: "id-" + i,
    name: "Category " + i,
  })).reduce((draft, category) => withPostCategory(draft, category, true), legacy);
  assert.throws(() => withPostCategory(full, ideas, true), /up to 5 categories/);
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

test("a real site's sample sections show the publication's own posts", () => {
  const post = (id, publishedAt, featured = false) => ({
    id, publicationId: "pub", title: id, image: "/i.svg", href: "/articles/" + id, publishedAt,
    author: "A", readingMinutes: 1, category: "", featured, status: "published",
  });
  const older = post("older", "2026-12-21T00:00:00Z");
  const newer = post("newer", "2026-12-22T00:00:00Z");
  const query = { source: "latest", count: 4, order: "newest", category: "", ids: [] };
  const env = { articles: [older, newer], publicationId: "pub", ownPosts: true };
  const ids = (source, patch = {}, environment = env) =>
    sectionArticles(source, { ...query, ...patch }, environment).posts.map((item) => item.id);

  for (const source of ["shared-demo", "demo", "placeholder"]) {
    assert.deepEqual(ids(source), ["newer", "older"]);
    // Nothing featured, or only sample posts hand-picked: the latest posts instead.
    assert.deepEqual(ids(source, { source: "featured" }), ["newer", "older"]);
    assert.deepEqual(ids(source, { source: "manual", ids: ["shared-demo-04"] }), ["newer", "older"]);
    assert.deepEqual(ids(source, { source: "related" }, { ...env, article: newer }), ["older"]);
    assert.deepEqual(ids(source, {}, { ...env, articles: [] }), []);
    assert.equal(sectionArticles(source, query, env).sample, false);
  }
  const featured = { ...env, articles: [post("star", "2026-12-20T00:00:00Z", true), newer] };
  assert.deepEqual(ids("shared-demo", { source: "featured" }, featured), ["star"]);
  // A writer's own choice is kept as is, and template previews still show samples.
  assert.deepEqual(ids("publication", { source: "featured" }), []);
  const preview = sectionArticles("shared-demo", query, { ...env, ownPosts: false });
  assert.equal(preview.sample, true);
  assert.equal(preview.posts.length, 4);
  assert.ok(preview.posts.every((item) => item.id.startsWith("shared-demo-")));
});

const newsletterCatalog = new URL("../../../api/prisma/catalog/", import.meta.url);
for (const file of readdirSync(newsletterCatalog).filter((name) => /newsletter|blank/.test(name))) {
  test(`${file} can be emailed exactly as the template comes`, () => {
    const { design: source } = JSON.parse(readFileSync(new URL(file, newsletterCatalog), "utf8"));
    const article = { ...newRecord("ready").draft, body: source.body };
    const postUrl = "https://publication.example/articles/ready";
    const send = (url) => prepareArticleEmail(
      article, source.email, "https://app.example", "2026-12-22T00:00:00Z",
      { unsubscribeUrl: "{{unsubscribe_url}}", postUrl: url },
    ).html;
    const blank = (JSON.stringify(source.body).match(/"href":""/g) ?? []).length;
    assert.equal(send(postUrl).split(`href="${postUrl}"`).length - 1, blank);
    const emailOnly = send(null);
    assert.ok(!emailOnly.includes(postUrl));
    assert.ok(!/<a(?![^>]*href)/.test(emailOnly));
    if (blank) assert.ok(!emailOnly.includes("Read the full story"));
    const web = renderBody(source.body, "web");
    assert.deepEqual(web.issues, []);
    if (blank) assert.ok(!web.html.includes("Read the full story"));
  });
}
const articleButton = (style, href = "https://publication.example/a") =>
  ({ type: "BodyButton", props: { id: "b", name: "Button", label: "Read more", href, style: { ...defaultBodyStyle, ...style } } });
const drawButton = (style, channel, href) =>
  renderBody({ root: { props: {} }, content: [articleButton(style, href)] }, channel).html;

test("buttons saved before the shared panel keep exactly the same HTML", () => {
  const link = '<a href="https://publication.example/a" style="display:inline-block;background-color:#214C39;color:#ffffff;padding:12px 20px;border-radius:20px;text-decoration:none;font-weight:600;">Read more</a>';
  const old = { radius: 20, buttonFill: "#214C39" };
  for (const channel of ["web", "email"]) assert.ok(drawButton(old, channel).includes(link), channel);
  const layout = (style) => renderNewsletter({ root: { props: {} }, content: [
    { type: "EmailButton", props: { id: "b", name: "Button", style: emailStyle({ label: "Go", url: "https://publication.example/a", widthMode: "Hug", padding: 14, ...style }) } },
  ] }).html;
  assert.ok(layout({}).includes('<tr><td align="left" style="padding:16px 24px;"><table role="presentation" border="0" cellspacing="0" cellpadding="0" align="left"><tr>'));
  assert.ok(layout({ marginTop: 4, marginLeft: 0 }).includes('<td align="left" style="padding:4px 24px 16px 0px;"><table'));
});

test("the first change to an old button keeps the rest of its look", () => {
  const { style } = articleButton({ radius: 20, buttonFill: "#214C39", align: "center" }).props;
  assert.deepEqual(changeBodyButton(style, { label: "Go" }), { label: "Go" });
  assert.deepEqual(changeBodyButton(style, { align: "right" }), { style: { ...style, align: "right" } });
  const saved = changeBodyButton(style, { borderWidth: 2, borderColor: "#111111" }).style;
  assert.deepEqual({ ...saved, button: undefined }, { ...style, button: undefined });
  const css = bodyButtonCss(bodyButtonStyle({ style: saved, label: "", href: "" }), "Arial");
  assert.deepEqual([css.backgroundColor, css.color, css.padding, css.borderRadius, css.fontWeight, css.fontSize, css.borderWidth, css.textAlign],
    ["#214C39", "#ffffff", "12px 20px 12px 20px", "20px", 600, "16px", "2px", "center"]);
});

test("an article button has the shared styles, sizes, border and padding on the site and in emails", () => {
  let style = { ...defaultBodyStyle, button: { ...NEW_EMAIL_BUTTON } };
  const box = () => bodyButtonStyle({ style, label: "Go", href: "" });
  assert.equal(buttonVariant(box()), "Filled");
  style = changeBodyButton(style, buttonVariantPatch(box(), "Outline")).style;
  style = changeBodyButton(style, { ...buttonSizePatch("L"), paddingLeft: 30 }).style;
  assert.equal(buttonVariant(box()), "Outline");
  const web = drawButton(style, "web");
  assert.match(web, /<a href="https:\/\/publication\.example\/a" style="display:inline-block;[^"]*padding:16px 16px 16px 30px;background-color:transparent;[^"]*border-width:2px;border-color:#2370D5;border-radius:40px;color:#2370D5;[^"]*font-size:16px;/);
  // Outlook ignores padding on a link, so an email needs the table.
  const email = drawButton(style, "email");
  assert.match(email, /<td align="left" bgcolor="transparent" style="background-color:transparent;border:2px solid #2370D5;border-radius:40px;mso-padding-alt:16px 16px 16px 30px;"><a href="https:\/\/publication\.example\/a" style="display:block;padding:16px 16px 16px 30px;/);
  // Emails collapse table borders, which would square the corners of a button with a border.
  assert.match(email, /<table [^>]*style="border-collapse:separate;border-spacing:0;"><tr><td align="left" bgcolor="transparent"/);
  // The space around it is the row's own padding, saved where it always was.
  style = { ...style, padding: 0 };
  assert.match(drawButton(style, "web"), /^<div style="padding:0px;/);
  assert.match(drawButton(style, "web"), /padding:16px 16px 16px 30px/);
});

test("a new button starts the same in all three places, and without a link in an article", () => {
  const files = ["./config.tsx", "../puck/newsletter/config.tsx", "../puck/website/block-defaults.ts"]
    .map((file) => readFileSync(new URL(file, import.meta.url), "utf8"));
  const blocks = [/ {4}BodyButton: \{[\s\S]*?defaultProps: (\{[\s\S]*?\n {6}\})/, / {4}EmailButton: \{[\s\S]*?defaultProps: (\{[\s\S]*?\n {6}\})/, / {2}(Button: \{[\s\S]*?\n {2}\})/]
    .map((pattern, index) => files[index].match(pattern)[1]);
  assert.match(blocks[0], /button: \{ \.\.\.NEW_EMAIL_BUTTON \}/);
  assert.match(blocks[0], /href: ""/);
  assert.match(blocks[1], /emailStyle\(\{ \.\.\.NEW_EMAIL_BUTTON \}\)/);
  assert.match(blocks[2], /\.\.\.NEW_BUTTON,/);
  assert.deepEqual(NEW_EMAIL_BUTTON, { ...NEW_BUTTON, radius: 40 });
  assert.deepEqual({ padding: NEW_BUTTON.padding, fontSize: NEW_BUTTON.fontSize }, BUTTON_SIZES.M);
  assert.equal(drawButton({ button: { ...NEW_EMAIL_BUTTON } }, "web", ""), "");
});

test("broken saved button settings can't reach the page", () => {
  const button = { background: "red;position:fixed", color: 'x"><script>', borderColor: "url(x)", radius: "9px;top:0",
    fontSize: "1;", weight: "900;", font: "Evil;x", paddingTop: "4;", padding: -5, widthMode: "Fixed", width: "1e9" };
  for (const channel of ["web", "email"]) {
    const html = drawButton({ button }, channel);
    assert.doesNotMatch(html, /position|script|url\(|top:0|Evil|1e9/);
    assert.match(html, /background-color:#FFFFFF/);
  }
  for (const broken of ["x", 5, true]) assert.match(drawButton({ button: broken }, "web"), /Read more/);
});

test("buttons with their own link keep it, and a mistyped link is still reported", () => {
  const button = (href) => ({ type: "BodyButton", props: { id: "b", name: "Go", label: "Go", href, style: defaultBodyStyle } });
  const body = { root: { props: {} }, content: [button("https://example.org/shop"), button(" "), button("not a link")] };
  const linked = linkBlankButtons(body, "https://publication.example/post");
  assert.deepEqual(linked.content.map((node) => node.props.href),
    ["https://example.org/shop", "https://publication.example/post", "not a link"]);
  assert.equal(linkBlankButtons(body, null).content.length, 2);
  assert.equal(renderBody(linked, "email").issues.length, 1);
});

test("the welcome email is rendered for sending with absolute images and the API's placeholders", () => {
  const publication = { name: "Morning Post", logoUrl: "/logo.png", mailingAddress: "18 Test Lane" };
  const baseUrl = "https://app.example";
  for (const { id } of welcomeStarters) {
    const design = createWelcomeDesign(id, publication.name);
    const saved = { subject: "Hello {{first_name}}", body: "", design };
    const { html, subject } = renderWelcomeEmail(saved, publication, baseUrl);
    assert.equal(subject, "Hello {{first_name}}");
    assert.deepEqual([...new Set(html.match(/\{\{[^}]*\}\}/g))].sort(), ["{{first_name}}", "{{unsubscribe_url}}"]);
    const images = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(images.length > 1);
    for (const src of images) assert.ok(src.startsWith("https://"), src);
    assert.ok(html.includes("18 Test Lane"));
  }
});

const shortLinks = {
  root: { props: {} },
  content: [
    { type: "BodyText", props: { id: "links", name: "Links", style: defaultBodyStyle,
      html: '<p><a href="/about">About</a> <a href="#pricing">Pricing</a> <a href="https://example.org/x">Other</a> <a href="mailto:hi@example.org">Mail</a></p>' } },
    { type: "BodyButton", props: { id: "button", name: "Button", label: "Contact", href: "/contact", style: defaultBodyStyle } },
    { type: "BodyImage", props: { id: "picture", name: "Picture", src: "/templates/cover.png", alt: "Cover", href: "/shop", style: defaultBodyStyle } },
  ],
};
const layoutLink = { type: "EmailText", props: { id: "layout-link", name: "Team", text: "Team",
  inlineContent: { html: '<p><a href="/team">Team</a></p>' }, style: emailStyle({}) } };
const hrefs = (html) => [...html.matchAll(/<a[^>]+href="([^"]+)"/g)].map((match) => match[1]);

test("short links in a newsletter open the writer's website, and pictures keep the app's address", () => {
  const email = { root: { props: { subject: "Hi", preheader: "" } }, content: [
    layoutLink,
    { type: "EmailArticleBody", props: { id: "body", name: "Article Content", showTitle: false, showMeta: false, style: emailStyle({}) } },
    emailWidget("EmailUnsubscribe", "unsubscribe"),
  ] };
  const send = (options) => prepareArticleEmail({ ...newRecord("story").draft, body: shortLinks }, email,
    "https://app.example", "2026-12-29", { unsubscribeUrl: "{{unsubscribe_url}}", ...options }).html;

  const onSite = send({ siteUrl: "https://news.jane.example", postUrl: "https://news.jane.example/articles/story" });
  assert.deepEqual(hrefs(onSite), [
    "https://news.jane.example/team", "https://news.jane.example/about", "https://news.jane.example/articles/story#pricing",
    "https://example.org/x", "mailto:hi@example.org", "https://news.jane.example/contact", "https://news.jane.example/shop",
    "{{unsubscribe_url}}",
  ]);
  assert.ok(onSite.includes('src="https://app.example/templates/cover.png"'));

  // An email-only post has no page of its own, so a section link opens the home page.
  const emailOnly = send({ siteUrl: "https://news.jane.example", postUrl: null });
  assert.ok(hrefs(emailOnly).includes("https://news.jane.example/#pricing"));
  assert.ok(hrefs(emailOnly).includes("https://news.jane.example/about"));
});

test("short links in the welcome email open the writer's website, and pictures keep the app's address", () => {
  const design = createWelcomeDesign("logoipsum", "Morning Post");
  const email = structuredClone(design.email);
  email.content.unshift(layoutLink);
  const { html } = renderWelcomeEmail({ subject: "Hi", body: "", design: { ...design, body: shortLinks, email } },
    { name: "Morning Post", logoUrl: "/logo.png" }, "https://app.example", "https://news.jane.example");
  for (const path of ["team", "about", "#pricing", "contact", "shop"])
    assert.ok(hrefs(html).includes(`https://news.jane.example/${path}`), path);
  assert.ok(!hrefs(html).some((href) => href.startsWith("https://app.example")));
  assert.ok(html.includes('src="https://app.example/templates/cover.png"'));
});

test("older welcome emails with only a subject and message can still be sent", () => {
  const saved = { subject: "Hi", body: "Hello {{first_name}}\n\nThanks & bye", design: null };
  const { html } = renderWelcomeEmail(saved, { name: "Morning Post" }, "https://app.example");
  assert.ok(html.includes("Hello {{first_name}}"));
  assert.ok(html.includes("Thanks &amp; bye"));
  assert.ok(html.includes('href="{{unsubscribe_url}}"'));
  assert.throws(() => renderWelcomeEmail({ ...saved, subject: "", body: "" }, { name: "Morning Post" }, "https://app.example"));
});

test("a welcome email leaves out buttons without a link and reports broken ones", () => {
  const design = createWelcomeDesign("logoipsum", "Morning Post");
  const button = (href) => ({ type: "BodyButton", props: { id: "b", name: "Go", label: "Start reading", href, style: defaultBodyStyle } });
  const send = (href) => renderWelcomeEmail(
    { subject: "Hi", body: "", design: { ...design, body: { root: { props: {} }, content: [button(href)] } } },
    { name: "Morning Post" }, "https://app.example").html;
  assert.ok(!send("").includes("Start reading"));
  assert.ok(send("https://example.org/a").includes("Start reading"));
  assert.throws(() => send("not a link"), /valid link/);
});

test("every starter email has its own name in the template preview", () => {
  const source = readFileSync(new URL("../components/dashboard/email-templates.tsx", import.meta.url), "utf8");
  for (const { id } of defaultNewsletterTemplates) assert.ok(source.includes(`"${id}": "`), id);
});

test("the welcome email settings say who gets it", () => {
  const source = readFileSync(new URL("../components/dashboard/welcome-email-settings.tsx", import.meta.url), "utf8");
  assert.ok(!source.includes("requires a connected email service"));
  assert.ok(source.includes("Imported subscribers do not get it."));
});

test("opening a post in the editor is not an edit: key order and empty zones do not count", () => {
  const saved = { title: "A", body: { root: { props: {} }, content: [{ type: "BodyText", props: { id: "a", html: "<p>Hi</p>" } }] } };
  const reordered = { ...saved, body: { content: [{ props: { html: "<p>Hi</p>", id: "a" }, type: "BodyText" }], root: { props: {} }, zones: {} } };
  assert.deepEqual(postChanges(saved, reordered, new Set()), {});
  const edited = { ...saved, body: { ...saved.body, content: [] } };
  assert.deepEqual(Object.keys(postChanges(saved, edited, new Set())), ["body"]);
});

test("the access hint matches where the post goes", () => {
  assert.equal(postAccessHint("EVERYONE", { web: true, email: true }), "Anyone can read all of it.");
  assert.match(postAccessHint("FREE", { web: false, email: true }), /only applies on your website/);
  assert.match(postAccessHint("PAID", { web: true, email: true }), /In the email, others get only the opening/);
  assert.doesNotMatch(postAccessHint("PAID", { web: true, email: false }), /email/);
});

test("an email without a banner shows its inbox settings until the header is selected", async () => {
  const { aeraNewsletterTemplate: { email } } = await import("./aera-newsletter.ts");
  const header = postHeaderSection(email);
  assert.equal(emailHeaderBanner(email), undefined);
  assert.equal(selectsPostHeader(email, undefined), false);
  assert.equal(selectsPostHeader(email, header.props.id), true);
  assert.equal(selectsPostHeader(email, header.props.content[0].props.id), false);
});

test("the article's block bar keeps the article selected; the rest of the layout selects the layout", () => {
  const layout = {};
  // Both bars are drawn inside the layout, whichever editor they belong to.
  const target = (overlay) => ({ closest: (selector) => selector === "[data-puck-overlay]" ? overlay : layout });
  assert.equal(pressesEmailLayout(target({}), layout, "content"), false);
  assert.equal(pressesEmailLayout(target({}), layout, "layout"), true);
  assert.equal(pressesEmailLayout(target(null), layout, "content"), true);
  const article = { closest: (selector) => selector === "[data-puck-overlay]" ? null : {} };
  assert.equal(pressesEmailLayout(article, layout, "layout"), false);
});

test("choosing a layer scrolls to article blocks as well as layout blocks", (t) => {
  globalThis.CSS = { escape: (value) => value };
  t.after(() => delete globalThis.CSS);
  const scrolls = [];
  const page = { querySelector: (selector) => selector === '[data-puck-component="article-button"]'
    ? { scrollIntoView: (options) => scrolls.push(options) } : null };
  showCanvasBlock(page, "article-button");
  assert.deepEqual(scrolls, [{ block: "nearest", inline: "nearest" }]);
  showCanvasBlock(page, "missing");
  assert.equal(scrolls.length, 1);
});

test("email columns stack on the phone canvas and stay side by side in the desktop email", () => {
  const limits = (file, columns) => {
    const found = {};
    postcss.parse(readFileSync(new URL(file, import.meta.url), "utf8")).walkAtRules("container", (container) =>
      container.walkRules(columns, ({ selector }) => {
        if (/:not\(\[data-channel="email"\]\)|\[data-channel="web"\]/.test(selector)) return;
        found[selector.match(/^\.\w+/)[0]] = container.params;
      }));
    return found;
  };
  // The phone canvas is 375px wide. In a small window the desktop email can be about 400px.
  assert.deepEqual(limits("./content.module.css", /^\.(columns|responsiveColumns)\b/),
    { ".responsiveColumns": "(max-width: 380px)", ".columns": "(max-width: 380px)" });
  assert.deepEqual(limits("../puck/newsletter/newsletter-blocks.module.css", /^\.columns\b/),
    { ".columns": "(max-width: 380px)" });
});

test("editor pop-ups share one frame, title, close button and way to open", () => {
  // The sign-in pop-up is the publication's own design, shown the way its readers see it.
  const own = ["sign-in-modal.tsx", "sign-in-modal.module.css"];
  for (const folder of ["../components/editor/", "./"]) {
    for (const file of readdirSync(new URL(folder, import.meta.url)).filter((name) => !own.includes(name))) {
      const read = () => readFileSync(new URL(folder + file, import.meta.url), "utf8");
      if (file.endsWith(".tsx") && file !== "editor-dialog.tsx" && read().includes("<dialog")) {
        for (const shared of ["useOpenDialog(dialog)", ".dialogTitle}", "<DialogClose "]) {
          assert.ok(read().includes(shared), `${file} has its own pop-up without ${shared}`);
        }
      }
      if (file.endsWith(".module.css")) postcss.parse(read()).walkRules(/dialog[^,]* h[12]$/i, (rule) =>
        assert.fail(`${file} gives a pop-up its own title: ${rule.selector}`));
    }
  }
  const style = {};
  postcss.parse(readFileSync(new URL("../components/editor/editor-shell.module.css", import.meta.url), "utf8")).walkRules(
    /^(h2\.dialogTitle|button\.dialogClose|\.pageDialogActions :is\(button, a\)|\.pageDialog)$/, (rule) =>
      rule.walkDecls(/^(font-size|width|min-height|border-radius)$/, ({ prop, value }) => {
        (style[rule.selector] ??= {})[prop] ??= value;
      }));
  assert.deepEqual(style, {
    ".pageDialog": { width: "min(440px, calc(100vw - 28px))", "border-radius": "16px" },
    "h2.dialogTitle": { "font-size": "20px" },
    "button.dialogClose": { width: "32px", "border-radius": "8px" },
    ".pageDialogActions :is(button, a)": { "min-height": "40px", "border-radius": "8px", "font-size": "13px" },
  });
});

test("closing a pop-up puts the keyboard back, or on the menu it was opened from", () => {
  const page = { activeElement: null };
  const element = (more = {}) => ({
    isConnected: true, ownerDocument: page, closest: () => null, focus() { page.activeElement = this; }, ...more,
  });
  const button = element();
  returnFocus(button);
  assert.equal(page.activeElement, button);
  const menuButton = element();
  // A closed menu hides its items, and a hidden item cannot take the keyboard.
  returnFocus(element({ focus() {}, closest: () => ({ querySelector: () => menuButton }) }));
  assert.equal(page.activeElement, menuButton);
  returnFocus(element({ isConnected: false }));
  returnFocus(null);
  assert.equal(page.activeElement, menuButton);
  // A button that turns off while its window loads has already lost the keyboard.
  assert.doesNotMatch(readFileSync(new URL("./newsletter-workspace.tsx", import.meta.url), "utf8"), /\sdisabled=\{props\.openingDelivery\}/);
});
