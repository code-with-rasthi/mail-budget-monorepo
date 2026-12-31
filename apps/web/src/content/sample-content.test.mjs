import test from "node:test";
import assert from "node:assert/strict";
import { avenueNewsletterTemplate } from "./avenue-newsletter.ts";
import { defaultNewsletterTemplates } from "./template-defaults.ts";
import { newArticleRecord } from "./fixtures.ts";
import { defaultBodyStyle } from "./model.ts";
import { documentBlocks, findSampleContent, normalizePhrase, publishWarning, sendWarning } from "./sample-content.ts";
import { SAMPLE_IMAGES, SAMPLE_LABELS, SAMPLE_PHRASES, SAMPLE_PROFILES, SAMPLE_TITLES } from "./sample-phrases.ts";
import { blankNewsletterDesign } from "./templates.ts";
import { defaultEmailMasthead } from "../puck/newsletter/masthead.ts";
import { setPostHeaderVisible } from "../puck/newsletter/post-sections.ts";
import { prepareArticleEmail } from "./email-template.ts";
import { FIRST_NAME_PLACEHOLDER } from "../puck/shared/first-name.ts";

// Section labels and lines that are fine to send exactly as the template has them.
const READY = new Set([
  "Good morning.", "Key points", "Lead", "Briefly", "Partner", "Seen", "Using", "Before you go",
  "(01)", "(02)", "(03)", "(04)", "(05)", "(06)", "01", "02", "03", "04", "05", "• • •",
  "A THOUGHT TO KEEP", "In today’s brief:", "WORKPLACE", "PARTNER FEATURE", "TECHNOLOGY",
  "READER TIP OF THE WEEK", "Quick Hits", "Trending tools", "Everything else today",
  "Highlights from the week", "What to look for:", "What we saw:", "What caught our eye:",
  "In pictures", "Read, watch, listen", "Overheard", "IN BRIEF", "IN PICTURES",
  "READ, WATCH, LISTEN", "READ", "WATCH", "LISTEN", "Read the full story", "Reply with your answer", "Powered by", "Publinn",
  "You get this email because you subscribed.", "You’re receiving this letter because you subscribed.",
  "You are receiving this email because you subscribed.",
  "You’re receiving this because you subscribed to this newsletter.",
  "Work", "Technology", "By the numbers", "Transport", "Design", "Quick Reads",
]);

const block = (type, props) => ({ type, props: { id: "mine", name: "Text", style: { ...defaultBodyStyle }, ...props } });
const post = (content, patch = {}) => ({
  ...newArticleRecord("post", "2026-12-23").draft,
  title: "Our spring garden notes", image: "",
  body: { root: { props: {} }, content },
  ...patch,
});
const both = { web: true, email: true };
const texts = (article, channels = both) => findSampleContent(article, channels).map(({ label, text }) => [label, text]);

for (const template of defaultNewsletterTemplates) {
  test(`${template.name}: every text and image it comes with is known`, () => {
    const phrases = new Set(SAMPLE_PHRASES);
    const labels = new Set(SAMPLE_LABELS.map((pair) => pair.join("\n")));
    const known = (name, text) => READY.has(text) || phrases.has(text) || labels.has(name + "\n" + text);
    const { subject, preheader, articleHeaderImage } = template.email.root.props;
    const missing = [subject, preheader].filter((text) => text && !SAMPLE_TITLES.includes(text));
    if (articleHeaderImage) {
      if (!SAMPLE_IMAGES.includes(articleHeaderImage.src)) missing.push(articleHeaderImage.src);
      if (!phrases.has(articleHeaderImage.alt)) missing.push(articleHeaderImage.alt);
    }
    for (const item of [...documentBlocks(template.body.content), ...documentBlocks(template.email.content)]) {
      missing.push(...item.phrases.filter((text) => !known(item.name, text)));
      missing.push(...item.images.flatMap(({ src, alt }) => [
        ...(SAMPLE_IMAGES.includes(src) ? [] : [src]), ...(known(item.name, normalizePhrase(alt)) ? [] : [alt]),
      ]));
      missing.push(...Object.values(item.profiles).filter((url) => !SAMPLE_PROFILES.includes(url)));
    }
    assert.deepEqual(missing, [], "Add new sample text to sample-phrases.ts, or to READY if it can be sent as it is.");
  });

  test(`${template.name}: an untouched post warns about its body, footer and brand`, () => {
    const article = post(template.body.content, { emailTemplate: template.email });
    const items = findSampleContent(article, both);
    assert.deepEqual([...new Set(items.map(({ area }) => area))], ["Email header", "Post body", "Email footer"]);
    assert.ok(items.some(({ target }) => /^layout:.*-(banner|wordmark)$/.test(target)));
    assert.ok(items.some(({ label, text }) => label.startsWith("Social links") && text === "Instagram, LinkedIn, Facebook"));
    // Every item leads to something that exists in the post.
    const ids = new Set([...documentBlocks(article.body.content), ...documentBlocks(template.email.content)].map(({ id }) => id));
    for (const { target } of items) assert.ok(target === "banner" || ids.has(target.slice(target.indexOf(":") + 1)), target);
    // Website-only posts show the same body, but no email layout.
    assert.deepEqual([...new Set(findSampleContent(article, { web: true, email: false }).map(({ area }) => area))], ["Post body"]);
  });

  test(`${template.name}: nothing is reported once its samples are replaced`, () => {
    const design = structuredClone(template);
    const edit = (nodes) => nodes.forEach(({ type, props }) => {
      if (typeof props.html === "string" && !READY.has(normalizePhrase(props.html))) props.html = "<p>Words of my own.</p>";
      if (type === "EmailText" && !props.text.includes("Publinn")) props.text = "Garden Notes";
      if (props.src) Object.assign(props, { src: "https://images.example.org/mine.jpg", alt: "My garden" });
      if (type === "EmailImage") props.style.alt = "My garden";
      if (props.profiles) props.profiles = { instagram: "https://www.instagram.com/gardennotes" };
      for (const slot of ["left", "right", "third", "fourth", "content", "social"]) if (props[slot]) edit(props[slot]);
    });
    edit(design.body.content);
    edit(design.email.content);
    if (design.email.root.props.articleHeaderImage)
      design.email.root.props.articleHeaderImage = { src: "https://images.example.org/banner.png", alt: "Garden Notes" };
    assert.deepEqual(texts(post(design.body.content, { emailTemplate: design.email })), []);
  });
}

test("posts from older template versions are recognised, whatever markup the editor saved", () => {
  const article = post([
    block("BodyText", {
      id: "opening", name: "Issue introduction",
      html: "<p><strong>Good morning, and welcome to the 2,140 people who joined us this week.</strong><br>I wrote this line.</p>",
    }),
    block("BodyList", {
      id: "tools", name: "Trending tools list",
      html: "<ul><li><p><strong>Budgetly</strong> – tracks team spending in one shared sheet</p></li><li><p>My own tool</p></li></ul>",
    }),
    block("BodyText", { id: "pine", html: "<p>Paper &amp; Pine makes notebooks from recycled paper, bound by hand in small&nbsp;batches. They sit flat on the table while you write.</p>" }),
    block("BodyHeading", { id: "title", name: "Small teams are beating big ones", html: "✱  Small teams are beating big ones" }),
    block("BodyText", { id: "sign", name: "Signature", html: "Daniel and the Avenue team" }),
  ], {
    emailTemplate: {
      root: { props: {
        subject: "", preheader: "", articleHeader: { cover: true },
        articleHeaderImage: { src: "https://cdn.example.org/mine.png", alt: "Logoipsum. Powered by Mailbudget." },
      } },
      content: [
        { type: "EmailHeader", props: { id: "header", name: "Email header", text: "" } },
        { type: "EmailArticleBody", props: { id: "body", name: "Body" } },
        { type: "EmailFooter", props: {
          id: "footer", name: "Logoipsum footer",
          text: "You’re receiving this because you subscribed to this newsletter.\n© Logoipsum. All rights reserved.",
        } },
      ],
    },
  });
  assert.deepEqual(texts(article), [
    ["Banner image description", "Logoipsum. Powered by Mailbudget."],
    ["Text", "Good morning, and welcome to the 2,140 people who joined us this week."],
    ["Text", "Budgetly – tracks team spending in one shared sheet"],
    ["Text", "Paper & Pine makes notebooks from recycled paper, bound by hand in small batches. They sit flat on the table while you write."],
    ["Text", "Small teams are beating big ones"],
    ["Text", "Daniel and the Avenue team"],
    ["Text", "© Logoipsum. All rights reserved."],
  ]);
});

test("a writer's own words are never reported, even when they resemble a sample", () => {
  assert.deepEqual(texts(post([
    block("BodyText", { html: "<p>A new study of 1,200 companies found that small teams ship more.</p><p>FINE</p><p>Your name</p>" }),
    block("BodyText", { html: "<p>Until next Sunday,</p><p>See you next Friday,</p>" }),
    block("BodyHeading", { name: "Heading", html: "A new way forward" }),
    block("BodyText", { html: '<p>Write to us@example.com or see <a href="https://notexample.com/story">this</a> and <a href="https://example.com.au">that</a>.</p>' }),
    block("BodyButton", { label: "Read the full story", href: "" }),
    block("BodyImage", { src: "https://images.example.org/ocean.png", alt: "The ocean" }),
  ], { title: "An untitled post", excerpt: "Small teams, big gardens" })), []);
});

test("links to example.com, untitled posts and sample details are reported where they can be fixed", () => {
  const article = post([
    block("BodyText", { id: "copy", html: '<p>Read <a target="_blank" href="https://www.example.com/story">more</a></p>' }),
    block("BodyButton", { id: "button", name: "Button", label: "Read more", href: "https://example.com" }),
  ], { title: "Untitled post", emailSubject: "Small teams are beating big ones", emailPreheader: "My own preview" });
  assert.deepEqual(findSampleContent(article, both), [
    { area: "Post details", label: "Title", text: "Untitled post", target: "title" },
    { area: "Post details", label: "Email subject", text: "Small teams are beating big ones", target: "subject" },
    { area: "Post body", label: "Link to example.com", text: "Read more", target: "content:copy" },
    { area: "Post body", label: "Link to example.com", text: "Read more", target: "content:button" },
  ]);
});

test("the blank design has nothing left to change", () => {
  const { body, email } = blankNewsletterDesign();
  assert.deepEqual(texts(post(body.content, { emailTemplate: email })), []);
});

test("an older blank design reports only its header: the footer line is replaced when an email is sent", () => {
  const { body } = blankNewsletterDesign();
  const email = { root: { props: { subject: "", preheader: "" } }, content: [
    { type: "EmailHeader", props: { id: "header", name: "Publication header", text: "YOUR PUBLICATION" } },
    { type: "EmailArticleBody", props: { id: "body", name: "Newsletter body" } },
    { type: "EmailFooter", props: { id: "footer", name: "Footer", text: "Your publication · Your address" } },
  ] };
  assert.deepEqual(texts(post(body.content, { emailTemplate: email })), [["Text", "YOUR PUBLICATION"]]);
  const hidden = { ...email, root: { props: { ...email.root.props, articleHeader: { headerText: false } } } };
  assert.deepEqual(texts(post(body.content, { emailTemplate: hidden })), []);
});

test("publishing checks what the website shows, and sending checks the email too", () => {
  const { body, email } = avenueNewsletterTemplate;
  const article = (patch) => post(body.content, { emailTemplate: email, publishOnWeb: true, sendEmail: true, ...patch });
  const areas = (warning) => new Set(warning.items.map(({ area }) => area));

  // Publishing never emails, so the email's own header and footer don't matter yet.
  const publish = publishWarning(article());
  assert.equal(publish.emails, false);
  assert.deepEqual([...areas(publish)], ["Post body"]);
  assert.equal(publishWarning(article({ publishOnWeb: false })), null);

  const send = sendWarning(article());
  assert.equal(send.emails, true);
  assert.ok(areas(send).has("Email header"));
  assert.ok(areas(send).has("Post body"));
  assert.ok(areas(sendWarning(article({ publishOnWeb: false }))).has("Post body"));

  const own = post([block("BodyText", { html: "<p>All mine.</p>" })], { publishOnWeb: true });
  assert.equal(publishWarning(own), null);
  assert.equal(sendWarning(own), null);
});

test("a header that is hidden, or made with a photo from the header gallery, is not reported", () => {
  const { body, email } = avenueNewsletterTemplate;
  const header = (design) => findSampleContent(post(body.content, { emailTemplate: design }), both)
    .filter(({ area }) => area === "Email header").map(({ label }) => label);
  assert.deepEqual(header(email), ["Sample image"]);
  assert.deepEqual(header(setPostHeaderVisible(email, false)), []);

  const gallery = setPostHeaderVisible(blankNewsletterDesign().email, true);
  assert.deepEqual(gallery.content[0].props.content[0].props.masthead, defaultEmailMasthead);
  assert.deepEqual(texts(post([], { emailTemplate: gallery })), []);
});

test("the subject and preview text are not reported twice when they follow the title and excerpt", () => {
  const items = findSampleContent(post([], {
    title: "Untitled post", emailSubject: "Untitled post",
    excerpt: "A few ideas worth making time for.", emailPreheader: "A few ideas worth making time for.",
  }), both);
  assert.deepEqual(items.map(({ target }) => target), ["title", "excerpt"]);
});

test("the sender's email leaves the first name for each subscriber, with the writer's own fallback", () => {
  const { email } = blankNewsletterDesign();
  const body = { root: { props: {} }, content: [block("BodyText", {
    id: "hello", html: '<p>Hi <budgetly-first-name data-owner="hello" data-fallback="kind {{reader}} &amp; friend">Sara</budgetly-first-name>!</p>',
  })] };
  const send = (firstName) => prepareArticleEmail(post(body.content, { emailTemplate: email }), email,
    "https://app.example.org", "2026-12-24", { publication: { name: "Garden Notes" }, firstName }).html;
  assert.match(send(FIRST_NAME_PLACEHOLDER), /Hi \{\{first_name\|kind reader &amp; friend\}\}!/);
  assert.match(send(undefined), /Hi kind \{\{reader\}\} &amp; friend!/);
});


test("Veeera renders the actual issue title once and includes its unsubscribe link", async () => {
  const { veeeraNewsletterTemplate: template } = await import("./veeera-newsletter.ts");
  const article = post(template.body.content, { title: "Our winter reading list", emailTemplate: template.email });
  const unsubscribeUrl = "https://publication.example/leave/reader";
  const { html } = prepareArticleEmail(article, template.email, "https://publication.example", "2026-12-24", {
    publication: { name: "Veeera" }, unsubscribeUrl,
  });
  assert.equal((html.match(/<h1\b[^>]*>Our winter reading list<\/h1>/g) ?? []).length, 1);
  const visible = html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, "");
  assert.equal((visible.match(/Our winter reading list/g) ?? []).length, 1);
  assert.ok(html.includes('href="' + unsubscribeUrl + '"'));
  assert.match(html, />Unsubscribe</);
  assert.ok(sendWarning(article).items.some(({ text }) => text.includes("steel globe")));
});

test("Journia renders the actual issue title once and links to unsubscribe", async () => {
  const { journiaNewsletterTemplate: template } = await import("./journia-newsletter.ts");
  const article = post(template.body.content, { title: "Our autumn reading list", emailTemplate: template.email });
  const unsubscribeUrl = "https://publication.example/leave/reader";
  const { html } = prepareArticleEmail(article, template.email, "https://publication.example", "2026-12-24", {
    publication: { name: "Journia" }, unsubscribeUrl,
  });
  assert.match(html, /<h1\b[^>]*>Our autumn reading list<\/h1>/);
  assert.equal((html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, "").match(/Our autumn reading list/g) ?? []).length, 1);
  assert.ok(html.includes('href="' + unsubscribeUrl + '"'));
  assert.match(html, />Unsubscribe</);
  assert.ok(sendWarning(article).items.some(({ text }) => text.includes("Tea and a plant")));
});
