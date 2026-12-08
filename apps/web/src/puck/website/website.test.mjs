import test from "node:test";
import assert from "node:assert/strict";
import {
  queryArticles,
  youtubeId,
  safeWebsiteLink,
  carouselIndex,
  carouselWindow,
} from "./queries.ts";
import { cloneWebsiteBlocks } from "./document-utils.ts";
import { backgroundStyle, getBackgroundType } from "./background.ts";
import { editorSlotContent } from "../../components/editor/editor-document.ts";
import { layoutSharedFooter } from "./site-part-layout.ts";
import { insertSections, sectionLocations, standaloneSections } from "./section-library.ts";
import {
  changeMargin,
  changeMarginUnit,
  hasPhoneMargin,
  marginStyles,
  marginTopOverlap,
  overlapLength,
  resetPhoneMargin,
} from "../shared/margin.ts";
import {
  changePadding,
  changePaddingUnit,
  paddingStyles,
  paddingValues,
  resetPhonePadding,
} from "../shared/padding.ts";

test("footer overlap adds matching desktop/phone clearance without changing the shared document", () => {
  const footer = {
    root: { props: { title: "Global footer" } },
    content: [
      {
        type: "Section",
        props: {
          id: "footer-wrap",
          style: { paddingTop: 24, paddingTopMobile: 12 },
          content: [
            {
              type: "Text",
              props: { id: "cta", text: "My subscription message", style: {} },
            },
          ],
        },
      },
      { type: "Section", props: { id: "extra", style: {}, content: [] } },
    ],
  };
  const before = structuredClone(footer);
  const rendered = layoutSharedFooter(footer, {
    marginTop: -192,
    marginTopMobile: -72,
  });
  assert.equal(paddingStyles(rendered.content[0].props.style).paddingTop, "216px");
  assert.equal(paddingStyles(rendered.content[0].props.style, "phone").paddingTop, "84px");
  assert.equal(rendered.content[0].props.content, footer.content[0].props.content);
  assert.equal(rendered.content[1], footer.content[1]);
  assert.equal(rendered.root, footer.root);
  assert.deepEqual(footer, before);
});

test("normal footer placements retain their layout and phone-only overlap stays independent", () => {
  const footer = {
    root: { props: {} },
    content: [
      {
        type: "Section",
        props: { id: "footer", style: { padding: 20 }, content: [] },
      },
    ],
  };
  assert.equal(layoutSharedFooter(footer, {}), footer);
  assert.equal(layoutSharedFooter(footer, { marginTop: 24, marginTopMobile: 12 }), footer);
  const phone = layoutSharedFooter(footer, { marginTopMobile: -48 });
  assert.equal(paddingStyles(phone.content[0].props.style).paddingTop, "20px");
  assert.equal(paddingStyles(phone.content[0].props.style, "phone").paddingTop, "68px");
  const inherited = layoutSharedFooter(footer, { marginTop: -40 });
  assert.equal(paddingStyles(inherited.content[0].props.style).paddingTop, "60px");
  assert.equal(paddingStyles(inherited.content[0].props.style, "phone").paddingTop, "60px");
  const empty = { root: { props: {} }, content: [] };
  assert.equal(layoutSharedFooter(empty, { marginTop: -192 }), empty);
});

test("legacy padding preserves per-side overrides and zero values without adding them together", () => {
  const style = {
    padding: 24,
    paddingTop: 80,
    paddingRight: 0,
    paddingBottomMobile: 12,
  };
  const before = structuredClone(style);
  assert.deepEqual(paddingStyles(style), {
    paddingTop: "80px",
    paddingRight: "0px",
    paddingBottom: "24px",
    paddingLeft: "24px",
  });
  assert.deepEqual(paddingStyles(style, "phone"), {
    paddingTop: "80px",
    paddingRight: "0px",
    paddingBottom: "12px",
    paddingLeft: "24px",
  });
  assert.deepEqual(style, before);
});

test("linked padding replaces every saved side while unlinked edits affect one side", () => {
  const style = { padding: 24, paddingTop: 80, paddingRight: 0 };
  const linked = {
    ...style,
    ...changePadding(style, "Left", 16, "desktop", true),
  };
  assert.deepEqual(paddingValues(linked), {
    Top: 16,
    Right: 16,
    Bottom: 16,
    Left: 16,
  });
  assert.equal(linked.padding, 16);
  const unlinked = {
    ...linked,
    ...changePadding(linked, "Top", 0, "desktop", false),
  };
  assert.deepEqual(paddingValues(unlinked), {
    Top: 0,
    Right: 16,
    Bottom: 16,
    Left: 16,
  });
  assert.equal(unlinked.paddingLinked, false);
});

test("padding units preserve decimals and phone overrides inherit each untouched desktop side", () => {
  const style = {
    padding: 2.5,
    paddingUnit: "rem",
    paddingTop: 0,
    paddingBottomMobile: 12,
  };
  assert.equal(paddingStyles(style).paddingLeft, "2.5rem");
  assert.equal(paddingStyles(style, "phone").paddingBottom, "12px");
  assert.equal(paddingStyles(style, "phone").paddingLeft, "2.5rem");
  const percentage = { ...style, ...changePaddingUnit(style, "%", "desktop") };
  assert.equal(paddingStyles(percentage).paddingLeft, "2.5%");
  assert.equal(paddingStyles(percentage, "phone").paddingBottom, "12px");
  const phone = {
    ...percentage,
    ...changePadding(percentage, "Left", 3, "phone", false),
  };
  assert.equal(paddingStyles(phone, "phone").paddingLeft, "3px");
  assert.equal(paddingStyles(phone).paddingLeft, "2.5%");
  const reset = { ...phone, ...resetPhonePadding() };
  assert.deepEqual(paddingStyles(reset, "phone"), paddingStyles(reset));
});

test("phone linked edits and unit changes remain separate from desktop padding", () => {
  const style = { padding: 20, paddingTop: 80 };
  const unitPatch = changePaddingUnit(style, "rem", "phone");
  const changed = { ...style, ...unitPatch };
  const linked = {
    ...changed,
    ...changePadding(changed, "Top", 1.25, "phone", true),
  };
  assert.deepEqual(paddingStyles(linked, "phone"), {
    paddingTop: "1.25rem",
    paddingRight: "1.25rem",
    paddingBottom: "1.25rem",
    paddingLeft: "1.25rem",
  });
  assert.deepEqual(paddingStyles(linked), paddingStyles(style));
  const restored = JSON.parse(JSON.stringify(linked));
  assert.deepEqual(paddingStyles(restored, "phone"), paddingStyles(linked, "phone"));
});

test("shared footer clearance adds pixels to rem and percentage padding without mutating the template", () => {
  const footer = {
    root: { props: {} },
    content: [
      {
        type: "Section",
        props: {
          id: "footer",
          style: {
            padding: 3,
            paddingUnit: "%",
            paddingTop: 5,
            paddingTopMobile: 1.5,
            paddingUnitMobile: "rem",
          },
          content: [],
        },
      },
    ],
  };
  const before = structuredClone(footer);
  const rendered = layoutSharedFooter(footer, {
    marginTop: -192,
    marginTopMobile: -72,
  });
  assert.equal(paddingStyles(rendered.content[0].props.style).paddingTop, "calc(5% + 192px)");
  assert.equal(
    paddingStyles(rendered.content[0].props.style, "phone").paddingTop,
    "calc(1.5rem + 72px)",
  );
  assert.equal(paddingStyles(rendered.content[0].props.style, "phone").paddingLeft, "3%");
  assert.deepEqual(footer, before);
});

test("legacy Flywill margins retain negative overlap, phone spacing and automatic horizontal centering", () => {
  const style = { marginTop: -192, marginTopMobile: -72, marginBottom: 24, outerGutter: true };
  const before = structuredClone(style);
  assert.deepEqual(marginStyles(style), {
    marginTop: "-192px",
    marginRight: "auto",
    marginBottom: "24px",
    marginLeft: "auto",
  });
  assert.deepEqual(marginStyles(style, "phone"), {
    marginTop: "-72px",
    marginRight: "auto",
    marginBottom: "24px",
    marginLeft: "auto",
  });
  assert.deepEqual(style, before);
});

test("margin sides accept explicit zero, negative values, decimals and relative units", () => {
  const style = {
    contentWidth: true,
    marginUnit: "rem",
    marginTop: -1.25,
    marginRight: 0,
    marginBottom: 2.5,
    marginLeft: -0.5,
  };
  assert.deepEqual(marginStyles(style), {
    marginTop: "-1.25rem",
    marginRight: "0rem",
    marginBottom: "2.5rem",
    marginLeft: "-0.5rem",
  });
  const percentage = { ...style, ...changeMarginUnit(style, "%", "desktop") };
  assert.equal(marginStyles(percentage).marginTop, "-1.25%");
  assert.equal(marginStyles(percentage).marginRight, "0%");
  assert.equal(
    marginStyles({ marginUnit: "px;position:absolute", marginTop: NaN, marginLeft: Infinity })
      .marginTop,
    "0px",
  );
  assert.equal(
    marginStyles({ marginUnit: "px;position:absolute", marginTop: NaN, marginLeft: Infinity })
      .marginLeft,
    "0px",
  );
});

test("linked margin edits update every side and unlinked edits leave the other sides unchanged", () => {
  const style = { marginTop: -192, marginTopMobile: -72, align: "center" };
  const linked = { ...style, ...changeMargin(style, "Top", -12, "desktop", true) };
  assert.deepEqual(marginStyles(linked), {
    marginTop: "-12px",
    marginRight: "-12px",
    marginBottom: "-12px",
    marginLeft: "-12px",
  });
  const unlinked = { ...linked, ...changeMargin(linked, "Right", 0, "desktop", false) };
  assert.deepEqual(marginStyles(unlinked), {
    marginTop: "-12px",
    marginRight: "0px",
    marginBottom: "-12px",
    marginLeft: "-12px",
  });
  assert.equal(marginStyles(unlinked, "phone").marginTop, "-72px");
});

test("changing margin units preserves auto alignment and untouched legacy phone pixel overrides", () => {
  const style = { marginTop: -24, marginTopMobile: -12, outerGutter: true };
  const changed = { ...style, ...changeMarginUnit(style, "rem", "desktop") };
  assert.equal(marginStyles(changed).marginLeft, "auto");
  assert.equal(marginStyles(changed).marginRight, "auto");
  assert.equal(changed.marginLeft, undefined);
  assert.equal(marginStyles(changed, "phone").marginTop, "-12px");
  const phoneUnit = { ...changed, ...changeMarginUnit(changed, "%", "phone") };
  assert.equal(marginStyles(phoneUnit, "phone").marginLeft, "auto");
  assert.equal(marginStyles(phoneUnit, "phone").marginTop, "-12%");
});

test("phone margins override all four sides independently and reset to desktop without changing saved desktop styles", () => {
  const style = { marginUnit: "rem", marginTop: -1.5, align: "center" };
  const phoneUnit = { ...style, ...changeMarginUnit(style, "%", "phone") };
  const top = { ...phoneUnit, ...changeMargin(phoneUnit, "Top", -2, "phone", false) };
  const right = { ...top, ...changeMargin(top, "Right", 3, "phone", false) };
  const bottom = { ...right, ...changeMargin(right, "Bottom", 4, "phone", false) };
  const phone = { ...bottom, ...changeMargin(bottom, "Left", 0, "phone", false) };
  assert.deepEqual(marginStyles(phone, "phone"), {
    marginTop: "-2%",
    marginRight: "3%",
    marginBottom: "4%",
    marginLeft: "0%",
  });
  assert.deepEqual(marginStyles(phone), marginStyles(style));
  assert.equal(hasPhoneMargin(phone, "Right"), true);
  assert.deepEqual(
    marginStyles(JSON.parse(JSON.stringify(phone)), "phone"),
    marginStyles(phone, "phone"),
  );
  const reset = { ...phone, ...resetPhoneMargin() };
  assert.equal(hasPhoneMargin(reset), false);
  assert.deepEqual(marginStyles(reset, "phone"), marginStyles(style));
});

test("relative-unit footer margins reserve matching clearance and leave shared source data untouched", () => {
  const footer = {
    root: { props: {} },
    content: [{ type: "Section", props: { id: "footer", style: { padding: 20 }, content: [] } }],
  };
  const before = structuredClone(footer);
  const placement = {
    marginTop: -2.5,
    marginUnit: "rem",
    marginTopMobile: -3,
    marginUnitMobile: "%",
  };
  const rendered = layoutSharedFooter(footer, placement);
  assert.equal(paddingStyles(rendered.content[0].props.style).paddingTop, "calc(20px + 2.5rem)");
  assert.equal(
    paddingStyles(rendered.content[0].props.style, "phone").paddingTop,
    "calc(20px + 3%)",
  );
  assert.equal(overlapLength(marginTopOverlap(placement, "desktop"), 24), "calc(2.5rem + 24px)");
  assert.equal(overlapLength(marginTopOverlap(placement, "phone"), 24), "calc(3% + 24px)");
  const noPhoneOverlap = layoutSharedFooter(footer, { ...placement, marginTopMobile: 0 });
  assert.equal(paddingStyles(noPhoneOverlap.content[0].props.style, "phone").paddingTop, "20px");
  assert.deepEqual(footer, before);
});

test("existing gradients keep their colours and support a zero-degree angle", () => {
  const value = {
    background: "#118DEE",
    gradientTo: "#B9DCF6",
    gradientAngle: 0,
  };
  assert.equal(getBackgroundType(value), "gradient");
  assert.equal(backgroundStyle(value).backgroundImage, "linear-gradient(0deg, #118DEE, #B9DCF6)");
  assert.equal(
    backgroundStyle({ ...value, gradientAngle: undefined }).backgroundImage,
    "linear-gradient(180deg, #118DEE, #B9DCF6)",
  );
});

test("solid mode disables the gradient while preserving both stored colours for switching back", () => {
  const value = {
    background: "#118DEE",
    gradientTo: "#B9DCF6",
    gradientAngle: 90,
    backgroundType: "solid",
  };
  const original = structuredClone(value);
  assert.equal(getBackgroundType(value), "solid");
  assert.deepEqual(backgroundStyle(value), {
    backgroundColor: "#118DEE",
    backgroundImage: undefined,
  });
  assert.equal(
    backgroundStyle({ ...value, backgroundType: "gradient" }).backgroundImage,
    "linear-gradient(90deg, #118DEE, #B9DCF6)",
  );
  assert.deepEqual(value, original);
  assert.equal(getBackgroundType({}), "solid");
});

test("background opacity affects both gradient colours without changing child opacity", () => {
  const value = {
    background: "#118DEE",
    gradientTo: "#B9DCF6",
    backgroundOpacity: 50,
  };
  assert.deepEqual(backgroundStyle(value), {
    backgroundColor: "transparent",
    backgroundImage:
      "linear-gradient(180deg, color-mix(in srgb, #118DEE 50%, transparent), color-mix(in srgb, #B9DCF6 50%, transparent))",
  });
  assert.equal(
    backgroundStyle({
      ...value,
      backgroundOpacity: 0,
    }).backgroundImage.includes("0%, transparent"),
    true,
  );
  assert.equal(
    backgroundStyle({ ...value, backgroundType: "solid" }).backgroundColor,
    "color-mix(in srgb, #118DEE 50%, transparent)",
  );
});

test("editor sibling lookup supports the installed Puck root zone and nested slots", () => {
  const content = [
    {
      type: "Section",
      props: {
        id: "section",
        content: [{ type: "Text", props: { id: "text" } }],
      },
    },
  ];
  const data = { root: {}, content };
  assert.equal(
    editorSlotContent(data, "root:default-zone", () => undefined),
    content,
  );
  assert.equal(
    editorSlotContent(data, "section:content", (id) =>
      content.find((item) => item.props.id === id),
    ),
    content[0].props.content,
  );
});

const article = (id, date, patch = {}) => ({
  id,
  publishedAt: date,
  publicationId: "flywill",
  status: "published",
  featured: true,
  category: "Research",
  ...patch,
});
const articles = [
  article("old", "2026-01-01"),
  article("new", "2026-02-01"),
  article("draft", "2026-03-01", { status: "draft" }),
  article("other", "2026-04-01", { publicationId: "other" }),
];
const query = {
  source: "latest",
  count: 4,
  order: "newest",
  category: "",
  ids: [],
};
test("article queries enforce publication, published status, order and count", () => {
  assert.deepEqual(
    queryArticles(articles, { ...query, count: 1 }, "flywill").map((p) => p.id),
    ["new"],
  );
  assert.deepEqual(
    queryArticles(articles, { ...query, order: "oldest" }, "flywill").map((p) => p.id),
    ["old", "new"],
  );
  assert.deepEqual(queryArticles(articles, { ...query, count: 0 }, "flywill"), []);
});
test("featured/category filters and manual order use the same published dataset", () => {
  assert.deepEqual(
    queryArticles(
      [...articles, article("unfeatured", "2026-05-01", { featured: false })],
      { ...query, source: "featured", category: "Research" },
      "flywill",
    ).map((p) => p.id),
    ["new", "old"],
  );
  assert.deepEqual(
    queryArticles(
      articles,
      { ...query, source: "manual", ids: ["old", "other", "draft", "new"] },
      "flywill",
    ).map((p) => p.id),
    ["old", "new"],
  );
  assert.deepEqual(queryArticles(articles, { ...query, category: "missing" }, "flywill"), []);
});
test("YouTube IDs only come from supported YouTube hosts and valid IDs", () => {
  for (const url of [
    "https://youtu.be/aqz-KE-bpKQ",
    "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
    "https://www.youtube.com/shorts/aqz-KE-bpKQ",
  ])
    assert.equal(youtubeId(url), "aqz-KE-bpKQ");
  for (const url of [
    "javascript:alert(1)",
    "https://youtube.com.evil.test/watch?v=aqz-KE-bpKQ",
    "https://example.com/aqz-KE-bpKQ",
    "https://youtube.com/watch?v=bad",
  ])
    assert.equal(youtubeId(url), null);
});
test("links reject executable and protocol-relative URLs", () => {
  assert.equal(safeWebsiteLink("javascript:alert(1)"), "#");
  assert.equal(safeWebsiteLink("//evil.test"), "#");
  assert.equal(safeWebsiteLink("#latest"), "#latest");
});
test("carousel advances, wraps and respects finite boundaries", () => {
  assert.deepEqual(carouselWindow(5, 3, 100, false).order, [2, 3, 4]);
  assert.equal(carouselWindow(3, 3, 2, false).stops, 1);
  assert.deepEqual(carouselWindow(5, 3, 4, true).order, [4, 0, 1, 2, 3]);
  assert.equal(carouselWindow(1, 3, 0, true).count, 1);
  assert.equal(carouselIndex(2, 1, 3, true), 0);
  assert.equal(carouselIndex(0, -1, 3, true), 2);
  assert.equal(carouselIndex(2, 1, 3, false), 2);
  assert.equal(carouselIndex(0, -1, 3, false), 0);
  assert.equal(carouselIndex(0, 1, 0, true), 0);
});
test("section copies get independent nested IDs/anchors while preserving content and queries", () => {
  const original = [
    {
      type: "Section",
      props: {
        id: "hero",
        anchor: "home",
        content: [{ type: "Posts", props: { id: "posts", query: { ids: ["old"] } } }],
      },
    },
  ];
  let i = 0;
  const first = cloneWebsiteBlocks(original, () => String(++i));
  const second = cloneWebsiteBlocks(original, () => String(++i));
  assert.notEqual(first[0].props.id, second[0].props.id);
  assert.notEqual(first[0].props.content[0].props.id, second[0].props.content[0].props.id);
  assert.notEqual(first[0].props.anchor, second[0].props.anchor);
  assert.deepEqual(first[0].props.content[0].props.query.ids, ["old"]);
  assert.equal(original[0].props.id, "hero");
  first[0].props.content[0].props.query.ids.push("new");
  assert.deepEqual(second[0].props.content[0].props.query.ids, ["old"]);
});

const sectionNode = (id, children = [], extra = {}) => ({
  type: "Section",
  props: { id, name: id, style: {}, content: children, ...extra },
});
const insertionFixture = () => ({
  root: { props: { title: "Authored page", background: "#FFFFFF" } },
  content: [
    { type: "SitePart", props: { id: "header", part: "header", style: {} } },
    sectionNode("hero"),
    sectionNode("flywill-white-panel", [sectionNode("latest"), sectionNode("featured")], {
      style: { marginTop: -192, marginTopMobile: -72 },
    }),
    {
      type: "SitePart",
      props: { id: "footer", part: "footer", style: { marginTop: -192, marginTopMobile: -72 } },
    },
  ],
});

test("section insertion targets a sibling inside its existing parent and preserves page overlap", () => {
  const data = insertionFixture();
  const before = structuredClone(data);
  const section = sectionNode("preset", [sectionNode("nested", [], { anchor: "content" })], {
    style: { background: "#2384EE", padding: 24, marginTop: -72 },
  });
  const originalPreset = structuredClone(section);
  let sequence = 0;
  const result = insertSections(data, [section], { afterId: "latest" }, () => String(++sequence));
  assert.deepEqual(result.selector, { zone: "flywill-white-panel:content", index: 1 });
  assert.deepEqual(
    result.data.content[2].props.content.map((item) => item.props.id),
    ["latest", result.id, "featured"],
  );
  const added = result.data.content[2].props.content[1];
  assert.equal(added.props.style.marginTop, 0);
  assert.equal(added.props.style.background, "#2384EE");
  assert.equal(added.props.style.padding, 24);
  assert.notEqual(added.props.content[0].props.id, "nested");
  assert.notEqual(added.props.content[0].props.anchor, "content");
  assert.equal(result.data.content[2].props.style.marginTop, -192);
  assert.equal(result.data.content[3].props.style.marginTop, -192);
  assert.deepEqual(data, before);
  assert.deepEqual(section, originalPreset);
});

test("adding at page end inserts before the shared footer and clears adjacency-only footer overlap", () => {
  const data = insertionFixture();
  const result = insertSections(data, [sectionNode("new")], { end: true }, () => "copy");
  assert.deepEqual(result.selector, { zone: "root:default-zone", index: 3 });
  assert.equal(result.data.content[3].props.id, result.id);
  assert.equal(result.data.content[4].props.part, "footer");
  assert.equal(result.data.content[4].props.style.marginTop, 0);
  assert.equal(result.data.content[4].props.style.marginTopMobile, 0);
  assert.equal(result.data.content[2].props.style.marginTop, -192);
  assert.equal(data.content[3].props.style.marginTop, -192);
});

test("inserting after the hero prevents the following overlapping panel from covering the new section", () => {
  const data = insertionFixture();
  const result = insertSections(data, [sectionNode("new")], { afterId: "hero" }, () => "copy");
  assert.equal(result.data.content[2].props.id, result.id);
  assert.equal(result.data.content[3].props.style.marginTop, 0);
  assert.equal(result.data.content[3].props.style.marginTopMobile, 0);
  assert.equal(result.data.content[4].props.style.marginTop, -192);
  assert.equal(data.content[2].props.style.marginTop, -192);
});

test("section destinations follow stable IDs after reordering and reject stale or shared-part targets", () => {
  const data = insertionFixture();
  data.content[2].props.content.reverse();
  const result = insertSections(data, [sectionNode("new")], { afterId: "latest" }, () => "copy");
  assert.deepEqual(result.selector, { zone: "flywill-white-panel:content", index: 2 });
  for (const id of ["missing", "header", "footer"])
    assert.throws(
      () => insertSections(data, [sectionNode("new")], { afterId: id }),
      /no longer available/,
    );
  assert.throws(() => insertSections(data, [], { end: true }), /Choose a section/);
  assert.throws(
    () => insertSections(data, [{ type: "Text", props: { id: "text" } }], { end: true }),
    /Choose a section/,
  );
});

test("empty pages accept independent sections and a saved insertion retains its structure", () => {
  const data = { root: { props: {} }, content: [] };
  const first = insertSections(data, [sectionNode("new")], { end: true }, () => "first");
  const second = insertSections(
    first.data,
    [sectionNode("new")],
    { afterId: first.id },
    () => "second",
  );
  assert.notEqual(first.id, second.id);
  assert.deepEqual(JSON.parse(JSON.stringify(second.data)), second.data);
  assert.deepEqual(
    sectionLocations(second.data).map((item) => item.id),
    [first.id, second.id],
  );
  assert.equal(sectionLocations(second.data)[0].nextId, second.id);
  const preset = sectionNode("source", [], {
    style: { marginTop: -72, marginTopMobile: -24, padding: 32 },
  });
  const standalone = standaloneSections([preset])[0];
  assert.equal(standalone.props.style.marginTop, 0);
  assert.equal(standalone.props.style.marginTopMobile, undefined);
  assert.equal(standalone.props.style.padding, 32);
  assert.equal(preset.props.style.marginTop, -72);
});
