import test from "node:test";
import assert from "node:assert/strict";
import { renderNewsletter, emailStyle, emailBannerStyle, normalizedEmailStyle, emailUrl } from "./render.ts";
import { defaultEmailMasthead, emailHeaderBanner, headerPhotoPatch, readEmailMasthead } from "./masthead.ts";
import { postHeaderLayout, setPostHeaderVisible } from "./post-sections.ts";
import { EMAIL_SECTION_TYPES } from "./widgets.ts";
import { planElementDrop, planLayerDrop } from "../../components/editor/layer-drop.ts";
import { customPaletteColor } from "../shared/palette.ts";
import { darkPreviewSurface, darkPreviewText } from "../../components/editor/email-preview-theme.ts";
import { dailyEditNewsletterTemplate } from "../../content/daily-edit-newsletter.ts";
import { newArticleRecord } from "../../content/fixtures.ts";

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

test("Daily Edit email renders the current post title once and includes the chart and unsubscribe link", () => {
  const title = "Three useful ideas for Monday";
  const article = {
    ...newArticleRecord("daily-test", "2026-12-29").draft,
    title, publicHref: "https://example.org/articles/monday", body: dailyEditNewsletterTemplate.body,
  };
  const result = renderNewsletter(dailyEditNewsletterTemplate.email, {
    article, baseUrl: "https://example.org", publication: { name: "The Daily Edit" },
  });
  assert.deepEqual(result.issues, []);
  // Readers see the title in the issue itself, not only in the page's <title>.
  const visible = result.html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, "");
  assert.equal(visible.split(title).length - 1, 1);
  assert.match(visible, new RegExp(`<h1\\b[^>]*>${title}</h1>`));
  assert.match(result.html, /href="https:\/\/example\.org\/articles\/monday"[^>]*>Open in browser/);
  assert.match(result.html, /src="https:\/\/example\.org\/templates\/daily-edit\/chart\.png"/);
  assert.match(result.html, /href="\{\{unsubscribe_url\}\}"/);
});

test("email dividers export dotted lines, width, inside padding, and optional label typography", () => {
  const divider = node("EmailDivider", { label: "A note",
    style: emailStyle({ dividerStyle: "dotted", dividerWidth: 72, borderWidth: 4, borderColor: "#345678",
      paddingUnit: "rem", padding: 0, paddingTop: 1.25, paddingRight: 0.5, paddingLeft: 1,
      font: "Georgia", fontSize: 13, weight: "Bold", color: "#123456", background: "#DDEEFF" }),
  });
  const layout = document([divider, footer()]);
  const result = renderNewsletter(layout);
  assert.deepEqual(result.issues, []);
  assert.match(result.html, /padding:20px 8px 0px 16px;padding:1.25rem 0.5rem 0rem 1rem;background-color:#DDEEFF;/);
  assert.match(result.html, /align="center" width="72%" style="width:72%;margin:0 auto;"/);
  assert.equal(result.html.match(/border-top:4px dotted #345678;/g)?.length, 2);
  assert.match(result.html, /font-family:Georgia, serif;font-size:13px;font-weight:700;[^"]*color:#123456;[^"]*">A note/);
  delete divider.props.label;
  assert.equal(renderNewsletter(layout).html.match(/border-top:4px dotted #345678;/g)?.length, 1);
  divider.props.style.dividerStyle = "unsafe;display:none";
  divider.props.style.dividerWidth = 250;
  const safe = renderNewsletter(layout).html;
  assert.match(safe, /align="center" width="100%"[^>]*><tr><td bgcolor="#345678" height="4"/);
  assert.doesNotMatch(safe, /unsafe/);
});

test("cropped pictures use the saved output and retain the original outside the email markup", () => {
  const image = node("EmailImage", { src: "https://publication.test/cropped.png", crop: {
    src: "https://publication.test/original.png", x: 0.25, y: 0, width: 0.75, height: 1,
  } });
  const result = renderNewsletter(document([image, footer()]));
  assert.match(result.html, /src="https:\/\/publication\.test\/cropped\.png"/);
  assert.doesNotMatch(result.html, /original\.png/);
  assert.deepEqual(result.issues, []);
});

test("local raster crops can appear in the editor preview without entering email output", () => {
  const src = "data:image/png;base64,AAAA";
  const layout = document([node("EmailImage", { src }), footer()]);
  assert.ok(renderNewsletter(layout, { allowLocalImages: true }).html.includes(src));
  const exported = renderNewsletter(layout);
  assert.ok(!exported.html.includes(src));
  assert.ok(exported.issues.some(({ blockId }) => blockId === "EmailImage"));
});

test("image link settings preserve legacy unlinked images and validate authored destinations", () => {
  const legacy = node("EmailImage", { src: "https://publication.test/image.jpg" });
  const linked = { ...legacy, props: { ...legacy.props, href: "https://publication.test/story" } };
  const render = (image) => renderNewsletter(document([image, footer()]));
  assert.doesNotMatch(render(legacy).html, /<a[^>]+href="https:\/\/example\.com\/story"[^>]*><img/);
  assert.match(render(linked).html, /<a href="https:\/\/publication\.test\/story"[^>]*><img/);
  const invalid = render({ ...linked, props: { ...linked.props, href: "javascript:alert(1)" } });
  assert.ok(invalid.issues.some(({ message }) => message.includes("image link URL")));
  assert.doesNotMatch(invalid.html, /href="javascript:/);
});

test("header links apply to the banner and leave its credit separate", () => {
  const image = node("EmailImage", { src: "/banner.png", href: "https://publication.test/story?a=1&b=2",
    masthead: { ...defaultEmailMasthead, logoSource: "custom", logoSrc: "/brand.png", logoAlt: "My logo",
      lineLogoSrc: "/partner.png", lineLogoAlt: "Partner" } });
  const render = () => renderNewsletter(document([image, footer()]), { baseUrl: "https://publication.test" });
  const result = render();
  assert.deepEqual(result.issues, []);
  assert.match(result.html, /href="https:\/\/publication\.test\/story\?a=1&amp;b=2"[^>]*><img data-email-logo="header"[^>]*><\/a>/);
  assert.match(result.html, /<\/a><\/td><\/tr><\/table><p[^>]*>Powered by <img data-email-logo="attribution"/);
  image.props.masthead.mode = "color";
  assert.match(render().html, /data-email-masthead="color"[^>]*><a href="https:\/\/publication\.test\/story/);
  assert.doesNotMatch(render().html, /banner\.png/);
  image.props.masthead.mode = "photo";
  assert.match(render().html, /banner\.png/);
  image.props.href = "javascript:alert(1)";
  const unsafe = render();
  assert.doesNotMatch(unsafe.html, /javascript:/);
  assert.ok(unsafe.issues.some(({ message }) => message.includes("image link URL")));
});

test("replacing a cropped header resets the crop only for a new image and retains its design", () => {
  const crop = { src: "/original.png", x: 0, y: 0, width: 1, height: 0.5 };
  const props = { src: "/crop.png", style: emailStyle({ radius: 12, alt: "Old" }), crop,
    masthead: { ...defaultEmailMasthead, logoSrc: "/logo.png", lineLogoSrc: "/credit.png" } };
  const update = (src) => ({ ...props, ...headerPhotoPatch(props, { src, alt: "New" }) });
  assert.deepEqual(update(props.src).crop, crop);
  const replaced = update("/different.png");
  assert.equal(replaced.crop, undefined);
  assert.equal(replaced.src, "/different.png");
  assert.equal(replaced.style.alt, "New");
  assert.equal(replaced.style.radius, 12);
  assert.deepEqual(replaced.masthead, props.masthead);
});

test("local header photos and both logos are available in preview only", () => {
  const src = "data:image/png;base64," + "A".repeat(4096);
  const image = node("EmailImage", { src, masthead: { ...defaultEmailMasthead, logoSource: "custom",
    logoSrc: src, logoAlt: "My logo", lineLogoSrc: src, lineLogoAlt: "Partner" } });
  const layout = document([image, footer()]);
  const preview = renderNewsletter(layout, { allowLocalImages: true });
  assert.deepEqual(preview.issues, []);
  assert.ok(preview.html.includes('background="' + src + '"'));
  assert.equal(preview.html.split('src="' + src + '"').length, 3);
  const exported = renderNewsletter(layout);
  assert.doesNotMatch(exported.html, /data:image/);
  assert.ok(exported.issues.some(({ blockId }) => blockId === image.props.id));
});

test("showing a header creates one real section and hiding it preserves every child", () => {
  const data = document([footer()]);
  const enabled = setPostHeaderVisible(data, true);
  const [header] = enabled.content;
  assert.equal(header.type, "EmailSection");
  assert.equal(header.props.name, "Header");
  const image = header.props.content[0];
  assert.deepEqual(image.props.masthead, defaultEmailMasthead);
  header.props.content.unshift(node("EmailImage", { id: "story", src: "/story.jpg" }));
  header.props.content.push(node("EmailText", { text: "Added to the header" }));
  header.props.name = "Custom title";
  assert.equal(emailHeaderBanner(enabled).banner, image);
  const render = (data) => renderNewsletter(data, { baseUrl: "https://publication.test" });
  const visible = render(enabled);
  assert.match(visible.html, /Added to the header/);
  assert.match(visible.html, /data-email-masthead/);
  const hidden = JSON.parse(JSON.stringify(setPostHeaderVisible(enabled, false)));
  const result = render(hidden);
  assert.doesNotMatch(result.html, /Added to the header|data-email-masthead|story\.jpg/);
  assert.match(result.html, /Publication address/);
  const restored = setPostHeaderVisible(postHeaderLayout(hidden), true);
  assert.deepEqual(restored, enabled);
  assert.deepEqual(render(restored), visible);
});

test("header layers accept new blocks, sibling moves and reordering in the existing section slot", () => {
  const data = setPostHeaderVisible(document([node("EmailText", { text: "Move me" }), footer()]), true);
  const header = data.content[0];
  const zone = header.props.id + ":content";
  const config = { components: {
    EmailSection: { fields: { content: { type: "slot", allow: EMAIL_SECTION_TYPES } } },
    EmailText: {}, EmailImage: {}, EmailButton: {},
  } };
  for (const type of ["EmailText", "EmailButton", "EmailImage"]) {
    assert.equal(planElementDrop(data, config, type, zone, 1).destinationZone, zone);
  }
  const move = planLayerDrop(data, config, "EmailText", zone, 0);
  assert.equal(move.type, "move");
  header.props.content.splice(move.destinationIndex, 0, ...data.content.splice(move.sourceIndex, 1));
  const reorder = planLayerDrop(data, config, "EmailText", zone, 2);
  assert.equal(reorder.destinationIndex, 1);
  assert.equal(emailHeaderBanner(data).banner, header.props.content[1]);
  assert.equal(planLayerDrop(data, config, header.props.id, zone, 0), null);
});

test("a standalone legacy banner gets a section without changing the original image or nearby sections", () => {
  const image = node("EmailImage", { name: "Header", src: "/cropped.jpg", href: "https://publication.test",
    crop: { src: "/original.jpg", x: 0, y: 0, width: 1, height: 0.5 } });
  const story = node("EmailSection", { id: "email-header", name: "Story", content: [node("EmailText", { text: "Story" })] });
  const source = document([image, story, footer()]);
  const layout = postHeaderLayout(source);
  assert.equal(layout.content[0].type, "EmailSection");
  assert.notEqual(layout.content[0].props.id, story.props.id);
  assert.deepEqual(layout.content[0].props.content, [image]);
  assert.equal(postHeaderLayout(layout), layout);
  assert.equal(source.content[0], image);
  const hidden = renderNewsletter(setPostHeaderVisible(layout, false));
  assert.match(hidden.html, /Story/);
  assert.deepEqual(hidden.issues, []);
});

test("header and banner spacing, borders and corners remain independent around the credit and added blocks", () => {
  const image = node("EmailImage", {
    src: "/header.png", masthead: { ...defaultEmailMasthead },
    style: emailStyle({ padding: 8, paddingLeft: 12, paddingRight: 16, radius: 7 }),
    bannerStyle: { paddingTop: 3, paddingRight: 12, paddingBottom: 5, paddingLeft: 20,
      borderColor: "#F4724C", borderWidth: 2, borderLeftWidth: 4, radius: 13 },
  });
  const section = node("EmailSection", { name: "Masthead",
    style: emailStyle({ padding: 10, borderColor: "#123456", borderWidth: 3, radius: 20 }),
    content: [image, node("EmailText", { text: "Extra header text" })],
  });
  const layout = document([section, footer()]);
  const before = structuredClone(layout);
  const render = (data) => renderNewsletter(data, { baseUrl: "https://publication.test" });
  const result = render(layout);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(layout, before);
  assert.match(result.html, /padding:10px 10px 10px 10px;[^"]*border:3px solid #123456;border-radius:20px;/);
  assert.match(result.html, /padding:8px 16px 8px 12px;[^"]*border:0px solid [^;]+;border-radius:0px;/);
  assert.match(result.html, /max-width:546px;[^>]*><tr><td><table[^>]*><tr><td data-email-masthead="photo"/);
  assert.match(result.html, /data-email-masthead="photo"[^>]*padding:3px 12px 5px 20px;border-style:solid;border-width:2px 2px 2px 4px;border-color:#F4724C;border-radius:13px;/);
  assert.match(result.html, /<\/table><p[^>]*>Powered by/);
  assert.ok(result.html.indexOf("Powered by") < result.html.indexOf("Extra header text"));
  image.props.masthead.mode = "color";
  assert.match(render(layout).html, /data-email-masthead="color"[^>]*border-color:#F4724C;border-radius:13px;/);
  assert.deepEqual(render(JSON.parse(JSON.stringify(layout))), render(layout));
});

test("plain banners keep their intrinsic photo and saved exterior spacing when inner padding is added", () => {
  const style = emailStyle({ padding: 18, radius: 9, borderWidth: 1, borderColor: "#ABCDEF" });
  const image = node("EmailImage", { name: "Banner", style, src: "/photo.jpg" });
  const layout = document([image, footer()]);
  const render = () => renderNewsletter(layout, { baseUrl: "https://publication.test" });
  assert.match(render().html, /padding:18px 18px 18px 18px;[^"]*border:1px solid #ABCDEF;border-radius:9px;/);
  const inner = emailBannerStyle(style, undefined, true);
  assert.equal(inner.padding, 0);
  assert.equal(inner.paddingLeft, 0);
  assert.equal(inner.radius, 9);
  assert.equal(emailBannerStyle(style, undefined, false).paddingLeft, 24);
  image.props.bannerStyle = { paddingUnit: "%", paddingLeft: 5, paddingRight: 7, radius: 4 };
  const { html, issues } = render();
  assert.deepEqual(issues, []);
  assert.match(html, /padding:18px 18px 18px 18px;[^"]*border:0px solid #ABCDEF;border-radius:0px;/);
  assert.match(html, /<img src="https:\/\/publication.test\/photo.jpg"[^>]*padding:0% 7% 0% 5%;[^>]*border-width:1px;border-color:#ABCDEF;border-radius:4px;/);
  assert.doesNotMatch(html, /Powered by/);
  assert.deepEqual(image.props.style, style);
});

test("header banner sizing and corners render alongside Header design settings", () => {
  const header = node("EmailImage", { src: "/header.png",
    style: emailStyle({ widthMode: "Fixed", width: 320, align: "right", radius: 17 }),
    masthead: { ...defaultEmailMasthead, strength: 72,
    logoSource: "custom", logoSrc: "/mark.png", logoAlt: "Publication mark", logoSize: 64, logoAlign: "right",
    words: "Together with", lineLogoSrc: "/partner.png", lineLogoAlt: "Partner" } });
  const section = node("EmailSection", { name: "Masthead", content: [header, node("EmailText", { text: "Still here" })] });
  const data = document([section, footer()]);
  assert.deepEqual(emailHeaderBanner(data), { banner: header, parentId: section.props.id });
  const { html, issues } = renderNewsletter(data, { baseUrl: "https://publication.test" });
  assert.deepEqual(issues, []);
  assert.match(html, /align="right" style="width:100%;max-width:320px;"/);
  assert.match(html, /data-email-masthead="photo" background="https:\/\/publication.test\/header.png"[^>]*align="right"/);
  assert.match(html, /data-email-masthead="photo"[^>]+border-radius:17px/);
  assert.match(html, /linear-gradient\(rgba\(21,35,21,0.72\)/);
  assert.match(html, /data-email-logo="header"[^>]*alt="Publication mark" height="64"/);
  assert.match(html, /Together with <img data-email-logo="attribution"[^>]*alt="Partner"/);
  assert.match(html, /Still here/);
});

test("solid headers can omit photos, and legacy banners keep their image markup", () => {
  const solid = node("EmailImage", { src: "", masthead: { ...defaultEmailMasthead, mode: "color",
    backgroundColor: "#AABBCC", logoSource: "none", showLine: false } });
  const legacy = node("EmailImage", { id: "original", name: "Banner", src: "https://publication.test/legacy.png" });
  const { html, issues } = renderNewsletter(document([solid, legacy, footer()]));
  assert.deepEqual(issues, []);
  assert.match(html, /data-email-masthead="color" bgcolor="#AABBCC"/);
  assert.match(html, /<img src="https:\/\/publication.test\/legacy.png"/);
  assert.doesNotMatch(html, /linear-gradient|data-email-logo="header"|Powered by/);
});

test("custom picker colors survive email normalization and export as compatible six-digit colors", () => {
  const custom = customPaletteColor("#2370D5");
  const appearance = { colors: [{ source: "#2370D5", value: "#7B3030" }] };
  const masthead = { ...defaultEmailMasthead, mode: "color", backgroundColor: custom,
    tintColor: custom, logoSource: "none", showLine: false };
  const header = node("EmailImage", { src: "", masthead });
  const text = node("EmailText", { text: "Custom body", style: emailStyle({ color: custom, background: "#2370D5" }) });
  const layout = document([header, text, footer()], { canvasColor: custom, emailAppearance: appearance });
  assert.equal(readEmailMasthead(masthead).backgroundColor, custom);
  assert.equal(normalizedEmailStyle(text.props.style).color, custom);
  const { html, issues } = renderNewsletter(layout);
  assert.deepEqual(issues, []);
  assert.match(html, /data-email-masthead="color" bgcolor="#2370D5"/);
  assert.match(html, /color:#2370D5/);
  assert.match(html, /background-color:#7B3030/);
  assert.doesNotMatch(html, /#2370D5FF/i);
});

test("rejects unsafe masthead media in the renderer", () => {
  const { html, issues } = renderNewsletter(document([node("EmailImage", { src: "javascript:photo()", masthead: {
    ...defaultEmailMasthead, logoSource: "custom", logoSrc: "javascript:logo()", lineLogoSrc: "javascript:line()",
    words: "Together <with>",
  } }), footer()]));
  assert.equal(issues.length, 1);
  assert.match(html, /Together &lt;with&gt;/);
  assert.doesNotMatch(html, /javascript:/);
});

test("dark preview maps light neutral surfaces and preserves saturated backgrounds", () => {
  assert.deepEqual(darkPreviewSurface([255, 255, 255]), [29, 31, 35]);
  assert.deepEqual(darkPreviewSurface([240, 91, 56]), [240, 91, 56]);
  assert.deepEqual(darkPreviewSurface([25, 35, 45]), [25, 35, 45]);
  const lightInk = darkPreviewText([20, 20, 20], [29, 31, 35]);
  assert.ok(lightInk.every((channel) => channel >= 145));
  assert.deepEqual(darkPreviewText([255, 255, 255], [29, 31, 35]), [255, 255, 255]);
  const darkInk = darkPreviewText([255, 255, 255], [240, 91, 56]);
  assert.ok(darkInk.every((channel) => channel <= 75));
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

test("formats only authored email copy, including nested headings, and resolves safe links", () => {
  const data = document([
    node("EmailSection", { content: [
      node("EmailHeading", { text: "Legacy <u>title</u>" }),
      node("EmailHeading", {
        text: "Heading fallback",
        inlineContent: { html: '<p><a href="/story"><strong>Read</strong> <em>this</em></a></p><p><s>old</s></p>' },
      }),
      node("EmailText", {
        text: "Text fallback",
        inlineContent: { html: '<p><u>Hi {{name}}</u> <a href="javascript:bad">here</a></p>' },
      }),
    ] }),
    footer(),
  ]);
  const { html, issues } = renderNewsletter(data, {
    baseUrl: "https://publication.test",
    personalize: (text) => text.replace("{{name}}", "A & B"),
  });
  assert.deepEqual(issues, []);
  assert.ok(html.includes("Legacy &lt;u&gt;title&lt;/u&gt;"));
  assert.match(html, /<h2 [^>]*><a href="https:\/\/publication.test\/story"[^>]*><strong>Read<\/strong> <em>this<\/em><\/a><br><s>old<\/s><\/h2>/);
  assert.ok(html.includes("<u>Hi A &amp; B</u>"));
  assert.doesNotMatch(html, /javascript:|fallback/);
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
  assert.match(html, /Publinn/);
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
