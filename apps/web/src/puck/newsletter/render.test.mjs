import test from "node:test";
import assert from "node:assert/strict";
import { renderNewsletter, emailStyle, normalizedEmailStyle, emailUrl } from "./render.ts";

const node = (type, props = {}) => ({
  type,
  props: { id: type, name: type, style: emailStyle(), ...props },
});
const footer = () =>
  node("EmailFooter", {
    text: "Publication address",
    unsubscribeLabel: "Unsubscribe",
    unsubscribeUrl: "{{unsubscribe_url}}",
  });
const document = (content, details = {}) => ({
  root: { props: { subject: "Newsletter", preheader: "Hello", ...details } },
  content,
});

test("exports escaped content and metadata rather than interpreting it as HTML", () => {
  const { html, issues } = renderNewsletter(
    document([node("EmailText", { text: '<script>alert("x")</script>\nA & B' }), footer()], {
      subject: "</title><script>bad</script>",
      preheader: '<img src=x onerror="bad">',
    }),
  );
  assert.deepEqual(issues, []);
  assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<br />A &amp; B"));
  assert.ok(html.includes("&lt;/title&gt;&lt;script&gt;bad&lt;/script&gt;"));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img src=x"));
});

test("exports inline italics, safely personalizes them, and preserves older plain text", () => {
  const data = document([
    node("EmailText", { text: "An old <em>label</em>." }),
    node("EmailText", {
      text: "",
      inlineContent: { html: '<p><em>Dear {{first_name}},</em> a <a href="javascript:bad">link</a>.</p>' },
    }),
    footer(),
  ]);
  const { html, issues } = renderNewsletter(data, {
    personalize: (value) => value.replace("{{first_name}}", "Sara & family"),
  });
  assert.deepEqual(issues, []);
  assert.match(html, /An old &lt;em&gt;label&lt;\/em&gt;\./);
  assert.match(html, /<em>Dear Sara &amp; family,<\/em>/);
  assert.doesNotMatch(html, /href="javascript:bad"/);
});

test("exports the publication footer with its saved styling and a recipient unsubscribe link", () => {
  const data = document([node("EmailFooter", {
    text: "Thanks for reading.",
    style: emailStyle({ footerLogoWidth: 92, color: "#6D2929" }),
    unsubscribeLabel: "",
    unsubscribeUrl: "{{unsubscribe_url}}",
  })]);
  const before = structuredClone(data);
  const publication = {
    name: "Ideas & News",
    logoUrl: "/publisher-logo.png",
    mailingAddress: "18 Test Lane\nMelbourne, VIC 3175\nAustralia",
  };
  const { html, issues } = renderNewsletter(data, {
    baseUrl: "https://example.test",
    publication,
    unsubscribeUrl: "https://example.test/unsubscribe?token=sample",
  });
  assert.deepEqual(issues, []);
  assert.match(html, /src="https:\/\/example\.test\/publisher-logo\.png" alt="Ideas &amp; News" width="92"/);
  assert.match(html, /18 Test Lane<br \/>Melbourne, VIC 3175<br \/>Australia/);
  assert.match(html, /href="https:\/\/example\.test\/unsubscribe\?token=sample"[^>]*>Unsubscribe/);
  assert.match(html, /color:#6D2929/);
  assert.match(html, /Thanks for reading/);
  assert.match(html, /Email Budget/);
  assert.doesNotMatch(html, /{{unsubscribe_url}}/);
  assert.deepEqual(data, before);

  data.content[0].props.text = "Your publication · Your address";
  const preview = renderNewsletter(data, { publication: { ...publication, logoUrl: null } }).html;
  assert.match(preview, /Ideas &amp; News/);
  assert.match(preview, /{{unsubscribe_url}}/);
  assert.doesNotMatch(preview, /Your publication · Your address/);
  assert.doesNotMatch(preview, /class="email-footer-inset"/);

  data.content[0].props.style = emailStyle({ footerInset: 8, padding: 24, radius: 12, background: "#3B1716" });
  const inset = renderNewsletter(data, { publication }).html;
  assert.match(inset, /class="email-footer-inset" style="padding:0 8px;"><table[^>]*><tr><td[^>]*padding:24px 24px 24px 24px;[^>]*background-color:#3B1716;[^>]*border-radius:12px/);
  assert.match(inset, /{{unsubscribe_url}}/);
});

test("exports per-side border widths and preserves the old uniform border syntax", () => {
  const { html } = renderNewsletter(document([
    node("EmailText", {
      text: "Different edges",
      style: emailStyle({ borderWidth: 2, borderTopWidth: 0, borderRightWidth: 5 }),
    }),
    node("EmailText", { text: "Uniform edges", style: emailStyle({ borderWidth: 2 }) }),
    footer(),
  ]));
  assert.match(html, /border-top:0px solid #E6E8ED;border-right:5px solid #E6E8ED;/);
  assert.match(html, /border-bottom:2px solid #E6E8ED;border-left:2px solid #E6E8ED;/);
  assert.match(html, /border:2px solid #E6E8ED;/);
});

test("rejects unsafe links, relative images, and unsafe unsubscribe links", () => {
  const { html, issues } = renderNewsletter(
    document([
      node("EmailButton", {
        style: emailStyle({ url: "javascript:alert(1)" }),
      }),
      node("EmailImage", { src: "/local-image.png" }),
      footer(),
      node("EmailFooter", { unsubscribeUrl: "data:text/html,bad" }),
    ]),
  );
  assert.equal(issues.length, 3);
  assert.ok(!html.includes("javascript:"));
  assert.ok(!html.includes("data:text/html"));
  assert.ok(!html.includes('src="/local-image'));
  assert.equal(
    emailUrl("https://example.com/image.png", { image: true }),
    "https://example.com/image.png",
  );
  assert.equal(emailUrl("mailto:reader@example.com"), "mailto:reader@example.com");
  assert.equal(emailUrl("https://example.com/\nattack"), null);
  assert.equal(emailUrl("{{unsubscribe_url}}", { unsubscribe: true }), "{{unsubscribe_url}}");
});

test("renders both independent columns and excludes editing-only markup", () => {
  const { html, issues } = renderNewsletter(
    document([
      node("EmailColumns", {
        left: [node("EmailText", { text: "Left story" })],
        right: [
          node("EmailImage", { src: "https://example.com/photo.png" }),
          node("EmailText", { text: "Right story" }),
        ],
      }),
      footer(),
    ]),
  );
  assert.deepEqual(issues, []);
  assert.ok(html.indexOf("Left story") < html.indexOf("Right story"));
  assert.ok(html.includes('class="email-column email-column-left"'));
  assert.ok(html.includes('class="email-column email-column-right"'));
  assert.ok(html.includes('role="presentation"'));
  assert.ok(!/display:\s*(flex|grid)|data-puck|contenteditable|<script|localhost/i.test(html));
  assert.ok(html.includes("{{unsubscribe_url}}"));
});

test("renders side-by-side columns and configurable footer Social Links", () => {
  const social = node("EmailSocialLinks", {
    display: "Icon + text",
    iconTone: "Light",
    iconSize: 18,
    profiles: { instagram: "https://www.instagram.com/example/", x: "", tiktok: "javascript:bad" },
    style: emailStyle({ borderWidth: 1, radius: 14 }),
  });
  const data = document([
    node("EmailColumns", {
      leftWidth: 25,
      stackOnMobile: false,
      left: [node("EmailText", { text: "01" })],
      right: [node("EmailText", { text: "Step title" })],
    }),
    node("EmailFooter", { ...footer().props, social: [social] }),
  ]);
  const context = { baseUrl: "https://example.test", publication: { name: "The Letter", logoUrl: "/logo.png" } };
  const { html, issues } = renderNewsletter(data, context);
  assert.equal(issues.length, 1);
  assert.match(html, /<td width="25%"/);
  assert.match(html, /<td width="75%"/);
  assert.doesNotMatch(html, /class="email-column|javascript:bad|tiktok-light|x-light/);
  assert.match(html, /href="https:\/\/www\.instagram\.com\/example\/"[^>]*border-radius:14px/);
  assert.match(html, /instagram-light\.png" alt="" width="18" height="18"[^>]*\/>Instagram/);
  assert.ok(html.indexOf("logo.png") < html.indexOf("instagram-light.png"));
  assert.match(html, /{{unsubscribe_url}}/);
  social.props.display = "Text only";
  assert.doesNotMatch(renderNewsletter(data, context).html, /instagram-light\.png/);
});

test("reports unsupported content instead of silently losing it", () => {
  const result = renderNewsletter(
    document([node("WebsiteHero"), node("EmailColumns", { left: [footer()], right: [] })]),
  );
  assert.equal(result.issues.length, 3);
  assert.ok(result.issues.some((issue) => issue.message.includes("unsupported email block")));
  assert.ok(result.issues.some((issue) => issue.message.includes("cannot be placed inside")));
  assert.ok(result.issues.some((issue) => issue.message.includes("Add a Footer")));
});

test("requires a footer and content before exporting", () => {
  assert.equal(renderNewsletter(document([])).issues.length, 2);
  assert.ok(
    renderNewsletter(document([node("EmailText", { text: "Hello" })])).issues.some((issue) =>
      issue.message.includes("Footer"),
    ),
  );
});

test("normalizes unsafe CSS and preserves document immutability", () => {
  const value = emailStyle({
    font: 'bad";background:url(x)',
    color: "red;position:fixed",
    padding: -90,
    fontSize: 999,
    columns: 12,
    shadow: "Strong",
  });
  const copy = structuredClone(value);
  const normalized = normalizedEmailStyle(value);
  assert.equal(normalized.font, "Arial");
  assert.equal(normalized.color, "#29334A");
  assert.equal(normalized.padding, 0);
  assert.equal(normalized.fontSize, 72);
  assert.equal(normalized.columns, 2);
  assert.equal(normalized.shadow, "None");
  assert.deepEqual(value, copy);
  const doc = document([node("EmailText", { text: "Text", style: value }), footer()]);
  const original = structuredClone(doc);
  const { html } = renderNewsletter(doc);
  assert.ok(!html.includes("background:url"));
  assert.deepEqual(doc, original);
});

test("all email block types export four-sided padding in px, percent, and rem", () => {
  const types = [
    "EmailHeader",
    "EmailText",
    "EmailImage",
    "EmailButton",
    "EmailDivider",
    "EmailColumns",
    "EmailFooter",
  ];
  for (const [unit, sides] of [
    ["px", [5, 0, 20, 10]],
    ["%", [5, 2, 7, 3]],
    ["rem", [1.25, 0, 2.5, 0.75]],
  ]) {
    for (const type of types) {
      const style = emailStyle({
        paddingUnit: unit,
        paddingTop: sides[0],
        paddingRight: sides[1],
        paddingBottom: sides[2],
        paddingLeft: sides[3],
      });
      const block = node(type, {
        ...footer().props,
        text: "Example",
        src: "https://example.com/image.png",
        style,
        left: [],
        right: [],
      });
      const original = structuredClone(block);
      const { html, issues } = renderNewsletter(document([block, footer()]));
      assert.deepEqual(issues, [], `${type} ${unit}`);
      assert.ok(
        html.includes(`padding:${sides.map((side) => `${side}${unit}`).join(" ")};`),
        `${type} ${unit}`,
      );
      assert.deepEqual(block, original);
    }
  }
});

test("email image width attributes account for asymmetric percent and rem padding", () => {
  const { html } = renderNewsletter(
    document([
      node("EmailImage", {
        src: "https://example.com/rem.png",
        style: emailStyle({
          paddingUnit: "rem",
          padding: 0,
          paddingLeft: 1,
          paddingRight: 2,
        }),
      }),
      node("EmailImage", {
        src: "https://example.com/percent.png",
        style: emailStyle({
          paddingUnit: "%",
          padding: 0,
          paddingLeft: 10,
          paddingRight: 5,
        }),
      }),
      footer(),
    ]),
  );
  assert.match(html, /src="https:\/\/example.com\/rem.png"[^>]*width="552"/);
  assert.match(html, /src="https:\/\/example.com\/percent.png"[^>]*width="510"/);
  assert.ok(html.includes("padding:0px 32px 0px 16px;padding:0rem 2rem 0rem 1rem;"));
});

test("padding normalization rejects unsafe units and invalid side values", () => {
  const style = emailStyle({
    paddingUnit: "px;background:url(bad)",
    paddingTop: Infinity,
    paddingRight: -3,
    paddingBottom: NaN,
    paddingLeft: 999,
  });
  const normalized = normalizedEmailStyle(style);
  assert.equal(normalized.paddingUnit, "px");
  assert.equal(normalized.paddingTop, 24);
  assert.equal(normalized.paddingRight, 0);
  assert.equal(normalized.paddingBottom, 24);
  assert.equal(normalized.paddingLeft, 80);
  const { html } = renderNewsletter(
    document([node("EmailText", { text: "Hello", style }), footer()]),
  );
  assert.ok(!html.includes("url(bad)"));
  assert.ok(html.includes("padding:24px 0px 24px 80px;"));
});
