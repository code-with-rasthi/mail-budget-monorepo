import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { BUTTON_ICONS, normalizeButtonIcon } from "./button-icons.ts";
import { HEADING_LEVEL_OPTIONS, isHeadingLevel } from "../shared/heading-levels.ts";
import { adjustCrop, cropPixels, FULL_CROP, isFullCrop, readImageCrop, replaceImageSource } from "../shared/image-crop.ts";
import { buttonVariant, buttonVariantPatch, buttonSizePatch } from "../shared/button-presets.ts";
import { pageMetadataText, pageSeo, sharingImageUrl } from "./page-seo.ts";
import { deviceOverrides } from "../shared/responsive-style.ts";
import { renderBody, renderDivider } from "../../content/render.ts";
import { dividerPaint } from "../shared/divider.ts";
import { offeredWebsiteBlocks, WEBSITE_BLOCKS, websiteStyle } from "./model.ts";
import { articleCardByline } from "./queries.ts";
import { templateWebImage, websitePhotoLoading } from "../../lib/template-images.ts";
import { archivePage as gridArchivePage } from "./archive.ts";
import { customPaletteColor, resolvePalettePaint } from "../shared/palette.ts";
import { contrastRatio, hexToHsv, hsvToHex } from "../../components/editor/color-picker-model.ts";
import {
  readSiteAppearance,
  resolveSiteBlockStyle,
  resolveSiteColor,
  resolveSitePaint,
  saveSiteAppearance,
  siteAppearance,
} from "./site-appearance.ts";
import {
  normalizeButtonIconStyle,
  buttonIconVariables,
  normalizeButtonHover,
  buttonEdgeVariables,
  buttonHoverPresentation,
  subscribeButtonPresentation,
} from "./button-style.ts";

test("compact cards show a publication post's author", () => {
  assert.equal(articleCardByline({ author: "Alex Rivera" }, "compact", "Dec 3, 2026"), "Alex Rivera");
});

test("Daily Edit Services wave crosses all three desktop step icon centers", () => {
  const svg = readFileSync(new URL("../../../public/templates/daily-edit/services-wave.svg", import.meta.url), "utf8");
  const path = svg.match(/<path d="([^"]+)"/)?.[1];
  assert.ok(path);
  const curveEnds = path.match(/[CSQ][^a-z]*/gi).map((segment) =>
    segment.trim().split(/\s+/).slice(-2).join(" "),
  );
  for (const center of ["26 20", "437 125", "847 20"]) {
    assert.ok(curveEnds.includes(center), `The connector should cross the icon center at ${center}`);
  }
});

test("website templates use compressed photos and keep lead images eager", () => {
  const hero = "/templates/forma/hero.png";
  const teamPhoto = "/templates/forma/alexander-morgan.png";
  assert.equal(templateWebImage(hero), "/template-images/forma/hero.webp");
  assert.equal(websitePhotoLoading(hero), "eager");
  assert.equal(websitePhotoLoading(teamPhoto), "lazy");
  assert.equal(websitePhotoLoading(teamPhoto, "eager"), "eager");
  assert.equal(templateWebImage("https://example.test/hero.png"), "https://example.test/hero.png");
});

test("the archive grid keeps three articles per row and honors search and pagination", () => {
  const posts = Array.from({ length: 8 }, (_, index) => ({
    id: String(index),
    title: index === 7 ? "A different subject" : `Garden story ${index}`,
    category: "Ideas",
  }));
  const initial = gridArchivePage(posts, "Ideas", 5, "garden", true);
  assert.deepEqual(initial.rows.map((row) => row.map(({ id }) => id)), [["0", "1", "2"], ["3", "4"]]);
  assert.equal(initial.hasMore, true);
  const expanded = gridArchivePage(posts, "Ideas", 8, "garden", true);
  assert.deepEqual(expanded.rows.map((row) => row.length), [3, 3, 1]);
  assert.equal(expanded.total, 7);
  assert.equal(expanded.hasMore, false);
});

test("image crop movement and resizing stay inside the original at all edges", () => {
  const cropped = adjustCrop(FULL_CROP, "nw", 0.25, 0.375);
  assert.deepEqual(cropped, { x: 0.25, y: 0.375, width: 0.75, height: 0.625 });
  assert.deepEqual(adjustCrop(cropped, "move", -4, 4), { ...cropped, x: 0, y: 0.375 });
  assert.deepEqual(adjustCrop(cropped, "se", 4, 4), cropped);
  const small = adjustCrop(cropped, "se", -4, -4, 1 / 10, 1 / 20);
  assert.deepEqual(cropPixels(small, 10, 20), { x: 3, y: 8, width: 1, height: 1 });
  assert.deepEqual(cropPixels(cropped, 800, 480), { x: 200, y: 180, width: 600, height: 300 });
});

test("image crop metadata survives JSON saves and is cleared when replacing or restoring an image", () => {
  const crop = { src: "/original.jpg", x: 0.25, y: 0, width: 0.75, height: 1 };
  assert.deepEqual(readImageCrop(JSON.parse(JSON.stringify(crop))), crop);
  assert.equal(readImageCrop({ ...crop, width: 2 }), undefined);
  assert.equal(readImageCrop({ ...crop, x: NaN }), undefined);
  assert.equal(isFullCrop(FULL_CROP), true);
  assert.deepEqual(replaceImageSource(crop.src), { src: "/original.jpg", crop: undefined });
  assert.deepEqual(replaceImageSource("/different.jpg"), { src: "/different.jpg", crop: undefined });
});

test("web and post heading style choices label each semantic heading level", () => {
  assert.deepEqual(HEADING_LEVEL_OPTIONS, Array.from({ length: 6 }, (_, index) => ({
    value: `h${index + 1}`, label: `Heading ${index + 1}`,
  })));
  assert.ok(HEADING_LEVEL_OPTIONS.every(({ value }) => isHeadingLevel(value)));
  assert.equal(isHeadingLevel("h7"), false);
  assert.equal(isHeadingLevel("p"), false);
});

test("inspector button presets update existing authored style properties without replacing unrelated settings", () => {
  const original = { background: "#2370D5", color: "#FFFFFF", borderColor: "#E8E8E8", borderWidth: 0,
    radius: 31, url: "/join", icon: "arrow-right", responsive: { mobile: { fontSize: 12 } } };
  assert.equal(buttonVariant(original), "Filled");
  const outline = { ...original, ...buttonVariantPatch(original, "Outline") };
  assert.equal(buttonVariant(outline), "Outline");
  assert.equal(outline.background, "transparent");
  assert.equal(outline.borderColor, "#2370D5");
  assert.equal(outline.url, "/join");
  const sized = { ...outline, ...buttonSizePatch("L") };
  assert.equal(sized.paddingTop, 16);
  assert.equal(sized.fontSize, 16);
  assert.equal(sized.radius, 31);
  assert.deepEqual(sized.responsive, original.responsive);
  assert.equal(buttonVariant({ ...sized, ...buttonVariantPatch(sized, "Text") }), "Text");
  assert.equal(buttonHoverPresentation({ enabled: true, motion: "lift" }).attributes["data-button-hover"], "lift");
  assert.equal(buttonHoverPresentation({ enabled: true, motion: "invalid" }).attributes["data-button-hover"], "");
});

test("a website button's link covers the whole button, border included, on every device", () => {
  const style = { ...websiteStyle("Button"), borderWidth: 1, borderBottomWidth: 6, borderLeftWidth: 4 };
  assert.deepEqual(buttonEdgeVariables({ ...style, responsive: { mobile: { borderBottomWidth: 2 } } }), {
    "--button-edge-desktop": "-1px -1px -6px -4px",
    "--button-edge-tablet": "-1px -1px -6px -4px",
    "--button-edge-mobile": "-1px -1px -2px -4px",
  });
  assert.deepEqual(buttonEdgeVariables(websiteStyle("Button")), {});

  const rules = {};
  postcss.parse(readFileSync(new URL("./website-blocks.module.css", import.meta.url), "utf8")).walkRules((rule) => {
    const device = rule.parent.type === "atrule" ? rule.parent.params : "all";
    rule.walkDecls(({ prop, value }) => { ((rules[rule.selector] ??= {})[device] ??= {})[prop] = value; });
  });
  const cover = rules[".buttonFrame > .button::after"];
  assert.equal(cover?.all.position, "absolute");
  assert.deepEqual(Object.values(cover).map(({ inset }) => inset),
    ["desktop", "tablet", "mobile"].map((device) => `var(--button-edge-${device}, 0)`));
  // These would make the link, not the button, the box that the click area fills.
  for (const [selector, devices] of Object.entries(rules)) {
    if (!/\.button(?::hover|:focus-visible)?$/.test(selector)) continue;
    for (const declarations of Object.values(devices))
      for (const prop of ["position", "filter", "transform", "translate"]) assert.equal(declarations[prop], undefined, selector);
  }
});

test("site palette edits follow saved swatch sources across surfaces without changing authored paint", () => {
  const header = { root: { props: { title: "Header" } }, content: [] };
  const defaults = siteAppearance(header, "cloudline");
  assert.equal(defaults.colors.length, 5);
  assert.equal(readSiteAppearance(header), undefined);
  const changed = { colors: [
    { source: "#2370d5", value: "#fff" },
    { source: "#FFFFFF", value: "#EEE" },
    { source: "#123456", value: "red;position:fixed" },
  ] };
  const paint = {
    background: "#2370d5", borderColor: "#fff", gradientTo: "#FFFFFF",
    color: "#123456", fieldBackground: "#FFF", buttonHover: "#2370D5",
    link: "#fff", backgroundImage: "/white.png",
    responsive: { mobile: { overlay: "#2370d5" } },
  };
  const saved = readSiteAppearance(saveSiteAppearance(header, changed));
  assert.equal(resolveSitePaint(paint, defaults), paint);
  assert.deepEqual(resolveSitePaint(paint, saved), {
    ...paint, background: "#FFFFFF", borderColor: "#EEEEEE", gradientTo: "#EEEEEE",
    fieldBackground: "#EEEEEE", buttonHover: "#FFFFFF", responsive: { mobile: { overlay: "#FFFFFF" } },
  });
  changed.colors[0].value = "#a43157";
  const editedAgain = readSiteAppearance(saveSiteAppearance(header, changed));
  assert.equal(resolveSiteColor(paint.background, editedAgain), "#A43157");
  assert.equal(paint.responsive.mobile.overlay, "#2370d5");
  assert.deepEqual(menuThemeVariables(undefined, true, editedAgain), { "--menu-hover-color": "#A43157" });
  assert.deepEqual(subscribeThemeVariables({ buttonBackground: "#29A35A" }, false, true, editedAgain), {
    "--subscribe-background": "#EEEEEE",
    "--subscribe-button-background": "#29A35A",
    "--subscribe-button-color": "#EEEEEE",
  });
});

test("picker HSV and contrast calculations round-trip colors and handle black and white", () => {
  for (const hex of ["#2370D5", "#7B3030", "#000000", "#FFFFFF", "#A0A0A0", "#FF0000", "#00FF00", "#0000FF"]) {
    assert.equal(hsvToHex(hexToHsv(hex)), hex);
  }
  assert.equal(hsvToHex({ h: 360, s: 1, v: 1 }), "#FF0000");
  assert.equal(contrastRatio("#000000", "#FFFFFF"), 21);
  assert.equal(contrastRatio("#FFFFFF", "#FFFFFF"), 1);
  assert.ok(contrastRatio("#102A3A", "#EBD7D3") >= 4.5);
});

test("custom colors stay independent while linked colors follow new palette values", () => {
  const palette = { colors: [{ source: "#2370D5", value: "#7B3030" }] };
  const custom = customPaletteColor("#2370d5");
  const authored = {
    color: custom, background: "#2370D5",
    responsive: { tablet: { overlay: custom }, mobile: { borderColor: "#2370D5" } },
    progress: { current: "#2370D5", completed: custom },
  };
  assert.deepEqual(resolvePalettePaint(authored, palette), {
    color: "#2370D5", background: "#7B3030",
    responsive: { tablet: { overlay: "#2370D5" }, mobile: { borderColor: "#7B3030" } },
    progress: { current: "#7B3030", completed: "#2370D5" },
  });
  assert.equal(resolvePalettePaint(authored, undefined).color, "#2370D5");
  assert.equal(resolvePalettePaint(authored, palette, true).color, custom);
  assert.equal(authored.color, custom);
  const body = { content: [{ type: "BodyText", props: { id: "text", html: "Custom paint", style: authored } }] };
  const { html } = renderBody(body, "web", undefined, undefined, undefined, false, undefined, { websiteAppearance: palette });
  assert.match(html, /color:#2370D5/);
  assert.match(html, /background-color:#7B3030/);
});

test("heading and body font defaults preserve block fonts and responsive overrides", () => {
  const appearance = { colors: [], headingFont: "Georgia", bodyFont: "Inter" };
  const style = {
    font: "Geist", useSiteFont: true,
    responsive: { tablet: { font: "Arial" }, mobile: { useSiteFont: true } },
  };
  const heading = resolveSiteBlockStyle(style, appearance, "Heading");
  assert.equal(heading.font, "Georgia, serif");
  assert.equal(deviceOverrides(heading, "tablet").font, "Arial");
  assert.equal(deviceOverrides(heading, "mobile").font, "Georgia, serif");
  assert.equal(style.font, "Geist");
  assert.match(resolveSiteBlockStyle({}, appearance, "Text").font, /font-site-inter/);
  for (const custom of [{ font: "Anton" }, { font: "Geist", useSiteFont: false }]) {
    assert.equal(resolveSiteBlockStyle(custom, appearance, "Heading"), custom);
  }
});

test("article rendering uses the website appearance only on the web channel", () => {
  const appearance = {
    colors: [{ source: "#2370D5", value: "#A43157" }],
    headingFont: "Georgia", bodyFont: "Inter",
  };
  const document = { content: [
    { type: "BodyHeading", props: { id: "heading", html: "Heading", style: { color: "#2370D5" } } },
    { type: "BodyText", props: { id: "text", html: "Paragraph" } },
    { type: "BodyText", props: { id: "override", html: "Custom", style: { font: "Times New Roman" } } },
    { type: "BodyButton", props: { id: "button", href: "https://example.com", label: "Visit" } },
  ] };
  const themed = (target) => renderBody(document, target, undefined, undefined, undefined, false, undefined, { websiteAppearance: appearance });
  assert.match(themed("web").html, /font-family:Georgia, serif;[^>]*color:#A43157/);
  assert.match(themed("web").html, /font-family:var\(--font-site-inter, Arial\), sans-serif/);
  assert.match(themed("web").html, /font-family:'Times New Roman',serif/);
  assert.match(themed("web").html, /background-color:#A43157/);
  assert.deepEqual(themed("email"), renderBody(document, "email"));
});

test("website components use a shared built-in icon set with stable IDs", () => {
  assert.equal(new Set(BUTTON_ICONS.map((icon) => icon.id)).size, BUTTON_ICONS.length);
  for (const id of ["arrow-left", "arrow-right", "arrow-up", "arrow-down", "arrow-up-right",
    "chevron-right", "plus", "check", "mail", "download", "pencil", "briefcase", "laptop"]) {
    assert.equal(normalizeButtonIcon(id), id);
  }
  for (const icon of BUTTON_ICONS) {
    assert.equal(normalizeButtonIcon(icon.id), icon.id);
    assert.ok(icon.label && icon.paths.length);
    assert.ok(icon.paths.every((path) => /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(path)));
  }
  for (const value of [undefined, null, "none", "unknown", "<svg onload=alert(1)>", {}])
    assert.equal(normalizeButtonIcon(value), "none");
});

test("sharing settings default to indexing and only use valid HTTP image URLs", () => {
  const data = (props) => ({ root: { props }, content: [] });
  assert.deepEqual(pageSeo(data({})), { seoTitle: "", seoDescription: "", sharingImageUrl: "", allowIndexing: true });
  for (const url of ["javascript:alert(1)", "data:image/png;base64,test", "//example.org/cover.png", "https://user:pass@example.org/"]) {
    assert.equal(sharingImageUrl(url), undefined);
  }
  assert.equal(pageSeo(data({ sharingImageUrl: "https://example.org/cover.png" })).sharingImageUrl, "https://example.org/cover.png");
  assert.equal(pageSeo(data({ allowIndexing: false })).allowIndexing, false);
});

test("the page SEO preview uses the same titles and descriptions as published metadata", () => {
  const publication = { publicationName: "AI Daily", publicationDescription: "Daily news and analysis" };
  assert.deepEqual(pageMetadataText({ ...publication, pageName: "Home page", path: "/" }), {
    title: "AI Daily", description: "Daily news and analysis",
  });
  assert.deepEqual(pageMetadataText({
    ...publication, pageName: "About", path: "/about", seoTitle: "Our story", seoDescription: "Meet the team",
  }), { title: "Our story · AI Daily", description: "Meet the team" });
  assert.deepEqual(pageMetadataText({ ...publication, pageName: "About", path: "/about" }), {
    title: "About · AI Daily", description: "Daily news and analysis",
  });
  assert.deepEqual(pageMetadataText({ pageName: "Local draft", path: "/" }), {
    title: "Local draft", description: undefined,
  });
});

test("Button icon styling supports order, size, zero spacing and inherited/custom colour safely", () => {
  assert.deepEqual(buttonIconVariables(), {
    "--button-icon-size": "20px",
    "--button-icon-gap": "8px",
    "--button-icon-color": "currentColor",
  });
  const value = { position: "after", size: 32, gap: 0, colorMode: "custom", color: "#913B35" };
  const before = structuredClone(value);
  assert.equal(normalizeButtonIconStyle(value).position, "after");
  assert.equal(buttonIconVariables(value)["--button-icon-size"], "32px");
  assert.equal(buttonIconVariables(value)["--button-icon-gap"], "0px");
  assert.equal(buttonIconVariables(value)["--button-icon-color"], "#913B35");
  const invalid = normalizeButtonIconStyle({
    size: Infinity,
    gap: -20,
    colorMode: "custom",
    color: "red;position:fixed",
    position: "absolute",
  });
  assert.equal(invalid.size, 20);
  assert.equal(invalid.gap, 0);
  assert.equal(invalid.position, "before");
  assert.equal(invalid.color, "#FFFFFF");
  assert.equal(normalizeButtonIconStyle({ size: 500 }).size, 64);
  assert.deepEqual(value, before);
});

test("hover styling is opt-in and emits only authored state overrides without rewriting normal styles", () => {
  assert.deepEqual(buttonHoverPresentation(), { variables: {}, attributes: {} });
  const disabled = { enabled: false, background: "#913B35", duration: 0 };
  const before = structuredClone(disabled);
  assert.deepEqual(buttonHoverPresentation(disabled), { variables: {}, attributes: {} });
  assert.deepEqual(disabled, before);
  const enabled = {
    ...disabled,
    enabled: true,
    color: "#FFFFFF",
    borderColor: "#913B35",
    iconColor: "#FFE6D8",
    shadow: "Soft",
  };
  const output = buttonHoverPresentation(enabled);
  assert.equal(output.variables["--button-hover-duration"], "0ms");
  assert.equal(output.variables["--button-hover-background"], "#913B35");
  assert.equal(output.variables["--button-hover-color"], "#FFFFFF");
  assert.equal(output.variables["--button-hover-border-color"], "#913B35");
  assert.equal(output.variables["--button-hover-icon-color"], "#FFE6D8");
  assert.match(output.attributes["data-button-hover"], /icon-color/);
  assert.equal(output.variables["--button-hover-shadow"], "0 3px 12px #1520380d");
  const one = buttonHoverPresentation({ enabled: true, color: "#112233" });
  assert.equal(one.attributes["data-button-hover"], "color");
  assert.equal(one.variables["--button-hover-background"], undefined);
  assert.equal(
    buttonHoverPresentation({ enabled: true, background: "transparent", shadow: "None" }).variables[
      "--button-hover-background"
    ],
    "transparent",
  );
});

test("hover presentation rejects unsupported CSS and bounds transitions", () => {
  const input = {
    enabled: true,
    background: "url(javascript:alert(1))",
    color: "red;position:fixed",
    borderColor: "#123456",
    iconColor: "var(--private)",
    shadow: "toString",
    duration: Infinity,
  };
  const before = structuredClone(input);
  const normal = normalizeButtonHover(input);
  assert.equal(normal.duration, 180);
  assert.equal(normal.background, undefined);
  assert.equal(normal.color, undefined);
  assert.equal(normal.shadow, undefined);
  assert.equal(buttonHoverPresentation(input).attributes["data-button-hover"], "border-color");
  assert.equal(normalizeButtonHover({ duration: 9000 }).duration, 2000);
  assert.deepEqual(input, before);
});

test("signup icon visibility defaults to legacy rendering and never leaves compact submit buttons empty", () => {
  assert.deepEqual(subscribeButtonPresentation(true, undefined, "Subscribe"), {
    compact: true,
    showIcon: true,
    label: "",
    ariaLabel: "Subscribe",
  });
  assert.deepEqual(subscribeButtonPresentation(false, undefined, "Join free"), {
    compact: false,
    showIcon: true,
    label: "Join free",
    ariaLabel: "Join free",
  });
  assert.deepEqual(subscribeButtonPresentation(true, false, "Join free"), {
    compact: false,
    showIcon: false,
    label: "Join free",
    ariaLabel: "Join free",
  });
  assert.equal(subscribeButtonPresentation(true, false, "").label, "Subscribe");
  assert.equal(subscribeButtonPresentation(false, undefined, "").label, "");
  assert.equal(subscribeButtonPresentation(false, false, "").ariaLabel, "Subscribe");
  assert.equal(subscribeButtonPresentation(true, true, "Continue", "Sign in").ariaLabel, "Sign in");
  assert.equal(subscribeButtonPresentation(true, false, "", "Sign in").label, "Sign in");
});
import { backgroundImageVariables, safeBackgroundImage } from "./background.ts";
import { responsiveLayoutVariables } from "../shared/responsive-layout.ts";
import {
  resolveResponsiveStyle,
  changeResponsiveStyle,
  resetResponsiveStyle,
  hasResponsiveOverride,
  RESPONSIVE_GROUPS,
  safeClasses,
} from "../shared/responsive-style.ts";

test("website responsive styles inherit desktop to tablet to mobile, preserving explicit zero and false", () => {
  const source = {
    fontSize: 40,
    padding: 20,
    opacity: 100,
    clip: true,
    responsive: {
      tablet: { fontSize: 28, paddingTop: 0, clip: false },
      mobile: { fontSize: 18 },
    },
  };
  const original = structuredClone(source);
  assert.equal(resolveResponsiveStyle(source, "desktop"), source);
  assert.equal(resolveResponsiveStyle(source, "tablet").paddingTop, 0);
  assert.equal(resolveResponsiveStyle(source, "mobile").paddingTop, 0);
  assert.equal(resolveResponsiveStyle(source, "mobile").clip, false);
  assert.equal(resolveResponsiveStyle(source, "mobile").fontSize, 18);
  assert.equal(resolveResponsiveStyle(source, "desktop").fontSize, 40);
  assert.deepEqual(source, original);
});
test("responsive edits retain desktop fields and unrelated devices; reset falls back to the inherited value", () => {
  let source = {
    fontSize: 40,
    responsive: {
      tablet: { fontSize: 28, color: "#000000" },
      mobile: { fontSize: 18 },
    },
  };
  source = {
    ...source,
    ...changeResponsiveStyle(source, "tablet", { fontSize: 24 }),
  };
  assert.equal(source.fontSize, 40);
  assert.equal(source.responsive.mobile.fontSize, 18);
  assert.equal(resolveResponsiveStyle(source, "tablet").fontSize, 24);
  source = {
    ...source,
    ...resetResponsiveStyle(source, "mobile", RESPONSIVE_GROUPS.Typography),
  };
  assert.equal(resolveResponsiveStyle(source, "mobile").fontSize, 24);
  assert.equal(hasResponsiveOverride(source, "mobile", RESPONSIVE_GROUPS.Typography), false);
  source = {
    ...source,
    ...resetResponsiveStyle(source, "tablet", ["fontSize"]),
  };
  assert.equal(resolveResponsiveStyle(source, "mobile").fontSize, 40);
  assert.equal(source.responsive.tablet.color, "#000000");
});
test("legacy phone settings win over inherited tablet settings and reset removes legacy values too", () => {
  const source = {
    padding: 24,
    paddingTopMobile: 0,
    paddingUnitMobile: "rem",
    widthMode: "Fixed",
    width: 200,
    widthModeMobile: "Fill",
    backgroundImage: "/desktop.png",
    backgroundImageMobile: "/phone.png",
    backgroundMobileMode: "custom",
    responsive: {
      tablet: { paddingTop: 12, width: 400, backgroundImage: "/tablet.png" },
    },
  };
  const mobile = resolveResponsiveStyle(source, "mobile");
  assert.equal(mobile.paddingTop, 0);
  assert.equal(mobile.paddingUnit, "rem");
  assert.equal(mobile.widthMode, "Fill");
  assert.equal(mobile.backgroundImage, "/phone.png");
  const reset = {
    ...source,
    ...resetResponsiveStyle(source, "mobile", [
      ...RESPONSIVE_GROUPS.Padding,
      ...RESPONSIVE_GROUPS.Background,
    ]),
  };
  const saved = JSON.parse(JSON.stringify(reset));
  assert.equal(resolveResponsiveStyle(saved, "mobile").paddingTop, 12);
  assert.equal(resolveResponsiveStyle(saved, "mobile").backgroundImage, "/tablet.png");
  assert.equal(source.paddingTopMobile, 0);
});
test("legacy automatic grid/stacking stays intact until explicitly edited; explicit desktop styles cascade", () => {
  const old = { direction: "Horizontal", columns: 4 };
  assert.equal(resolveResponsiveStyle(old, "tablet").columns, 2);
  assert.equal(resolveResponsiveStyle(old, "mobile").columns, 1);
  assert.equal(resolveResponsiveStyle(old, "mobile").direction, "Vertical");
  const edited = {
    ...old,
    ...changeResponsiveStyle(old, "desktop", {
      direction: "Horizontal",
      columns: 3,
    }),
  };
  assert.equal(resolveResponsiveStyle(edited, "tablet").columns, 3);
  assert.equal(resolveResponsiveStyle(edited, "mobile").columns, 3);
  assert.equal(resolveResponsiveStyle(edited, "mobile").direction, "Horizontal");
  assert.equal(resolveResponsiveStyle(old, "desktop").columns, 4);
});
test("content/identity and per-device visibility stay global while visual properties become overrides", () => {
  const source = { padding: 24 };
  const patch = changeResponsiveStyle(source, "mobile", {
    paddingTop: 0,
    label: "Read more",
    cssClass: "cta",
    hideTablet: true,
  });
  assert.equal(patch.label, "Read more");
  assert.equal(patch.cssClass, "cta");
  assert.equal(patch.hideTablet, true);
  assert.equal(patch.responsive.mobile.paddingTop, 0);
  assert.equal(patch.responsive.mobile.hideTablet, undefined);
  assert.equal(safeClasses('hero featured-card <script> x"bad 123bad'), "hero featured-card");
});
import { resolvePageLink, draftPreviewHref, templatePagePath } from "./page-links.ts";
import {
  validTestimonials,
  normalizeTestimonialTheme,
  sampleTestimonials,
  defaultTestimonialTheme,
} from "./testimonials-model.ts";

test("responsive background images inherit desktop, support a phone override/removal and reject executable sources", () => {
  const style = {
    backgroundType: "image",
    backgroundImage: "/editor/landscape.svg",
    backgroundSize: "cover",
    backgroundPosition: "right center",
    backgroundOpacity: 45,
  };
  const before = structuredClone(style);
  const inherited = backgroundImageVariables(style);
  assert.equal(inherited["--background-image"], 'url("/editor/landscape.svg")');
  assert.equal(inherited["--phone-background-image"], inherited["--background-image"]);
  assert.equal(inherited["--background-image-opacity"], 0.45);
  const phone = backgroundImageVariables({
    ...style,
    backgroundMobileMode: "custom",
    backgroundImageMobile: "/templates/cloudline/about/team-placeholder.svg",
    backgroundPositionMobile: "center top",
    backgroundSizeMobile: "contain",
  });
  assert.equal(phone["--phone-background-position"], "center top");
  assert.equal(phone["--phone-background-size"], "contain");
  assert.notEqual(phone["--phone-background-image"], inherited["--background-image"]);
  assert.equal(
    backgroundImageVariables({ ...style, backgroundMobileMode: "none" })[
      "--phone-background-image"
    ],
    "none",
  );
  assert.equal(
    backgroundImageVariables({
      ...style,
      backgroundMobileMode: "custom",
      backgroundImageMobile: "",
    })["--phone-background-image"],
    inherited["--background-image"],
  );
  for (const url of [
    "javascript:alert(1)",
    "//evil.example/image.png",
    "data:text/html,test",
    "https://user:secret@example.com/image.png",
    "/test\nimage.png",
  ])
    assert.equal(safeBackgroundImage(url), "");
  assert.equal(
    backgroundImageVariables({
      ...style,
      backgroundImage: "javascript:alert(1)",
    })["--background-image"],
    "none",
  );
  assert.deepEqual(backgroundImageVariables({ backgroundType: "solid" }), {});
  assert.deepEqual(style, before);
});

test("phone layout keeps explicit zero values, fills cards independently and leaves desktop settings intact", () => {
  const style = {
    direction: "Vertical",
    contentAlign: "left",
    minHeight: 350,
    minHeightMobile: 0,
    verticalAlignMobile: "bottom",
    contentAlignMobile: "stretch",
    widthModeMobile: "Fill",
    width: 340,
    maxWidth: 340,
  };
  const original = structuredClone(style),
    result = responsiveLayoutVariables(style);
  assert.equal(result["--phone-min-height"], "0px");
  assert.equal(result["--phone-justify"], "flex-end");
  assert.equal(result["--slot-align"], "flex-start");
  assert.equal(result["--slot-phone-align"], "stretch");
  assert.equal(result["--phone-width"], "100%");
  assert.equal(result["--phone-max-width"], "100000px");
  assert.equal(Object.hasOwn(responsiveLayoutVariables({}), "--phone-min-height"), false);
  assert.equal(
    responsiveLayoutVariables({ directionMobile: "Horizontal" })["--phone-slot-direction"],
    "row",
  );
  assert.equal(
    responsiveLayoutVariables({ minHeightMobile: NaN })["--phone-min-height"],
    undefined,
  );
  assert.deepEqual(style, original);
});

test("page-bound buttons follow custom paths and new-tab preview links stay in the saved website", () => {
  const pages = [
    { id: "home", path: "/" },
    { id: "sponsor", path: "/partner-with-us" },
  ];
  assert.equal(resolvePageLink("/sponsor#form", "sponsor", pages), "/partner-with-us#form");
  assert.equal(resolvePageLink("/sponsor", "deleted", pages), "#");
  assert.equal(resolvePageLink("javascript:alert(1)", undefined, pages), "#");
  assert.equal(
    draftPreviewHref("/partner-with-us#form", pages),
    "/preview/website?page=sponsor#form",
  );
  assert.equal(draftPreviewHref("/", pages), "/preview/website?page=home");
  assert.equal(draftPreviewHref("https://example.com/", pages), "https://example.com/");
  assert.equal(draftPreviewHref("#form", pages), "#form");
});

test("testimonials retain editable content, normalize appearance and stay outside email documents", () => {
  assert.ok(validTestimonials(sampleTestimonials));
  assert.equal(validTestimonials([{ ...sampleTestimonials[0], quote: 7 }]), false);
  assert.equal(validTestimonials(Array.from({ length: 31 }, () => sampleTestimonials[0])), false);
  const theme = normalizeTestimonialTheme({
    ...defaultTestimonialTheme,
    background: "transparent",
    quoteSize: 900,
    imageSize: -4,
    authorColor: "red;display:none",
  });
  assert.equal(theme.background, "transparent");
  assert.equal(theme.quoteSize, 48);
  assert.equal(theme.imageSize, 24);
  assert.equal(theme.authorColor, defaultTestimonialTheme.authorColor);
  const data = {
    root: { props: {} },
    content: [
      {
        type: "Testimonials",
        props: {
          id: "testimonials",
          style: {},
          items: sampleTestimonials,
          theme,
          settings: { visible: 1 },
        },
      },
    ],
  };
  assert.ok(validDocument(JSON.parse(JSON.stringify(data))));
  assert.equal(validDocument(data, true), false);
  assert.equal(inspectorControls("Section", {}).has("backgroundImage"), true);
  assert.equal(inspectorControls("Container", {}).has("responsiveLayout"), true);
  assert.equal(inspectorControls("Image", {}).has("backgroundImage"), false);
  assert.equal(inspectorControls("EmailColumns", {}).has("responsiveLayout"), false);
  const preview = preparePreviewDocument(data);
  assert.deepEqual(preview.content[0].props.items, sampleTestimonials);
  assert.deepEqual(data.content[0].props.items, sampleTestimonials);
});
import {
  defaultInquiryFields,
  defaultFormSteps,
  defaultFormTheme,
  exampleFormFields,
  fieldsAfterStepChange,
  formStepGroups,
  groupFormFields,
  defaultProcess,
  defaultProcessSteps,
  formButtonPadding,
  normalizeFormTheme,
  normalizeProcess,
  validFormFields,
  validProcessSteps,
  validateInquiry,
  customHtmlDocument,
} from "./builder-model.ts";
import { validDocument } from "../../components/editor/workspace-model.ts";
import { MAX_PAGE_CSS_LENGTH, pageCssError, scopedPageCss } from "./page-custom-css.ts";
import { formCompletionResult } from "./form-completion.ts";
import { linkedPage, saveDestination } from "../../components/editor/link-destination.ts";
import { SIGN_IN_MODAL_HREF } from "./modal-link.ts";
import {
  normalizeFormChips,
  normalizeFormNavigation,
  normalizeFormProgress,
  normalizeFormStepHeading,
} from "./form-appearance.ts";

test("form completion keeps legacy destinations and resolves custom published pages by ID", () => {
  const fallback = { message: "Thanks", path: "/" };
  const pages = [{ id: "thanks", path: "/renamed-thank-you" }, { id: "unsafe", path: "/\\example.test" }];
  assert.deepEqual(formCompletionResult(undefined, pages, fallback), { path: "/", message: "Thanks" });
  assert.deepEqual(formCompletionResult({ action: "message", message: "  Saved  " }, pages, fallback),
    { path: undefined, message: "Saved" });
  assert.equal(formCompletionResult({ action: "page", pageId: "thanks" }, pages, fallback).path, "/renamed-thank-you");
  for (const pageId of ["removed", "unsafe"]) {
    assert.deepEqual(formCompletionResult({ action: "page", pageId }, pages, fallback), { path: undefined, message: "Thanks" });
  }
});

test("link chooser preserves site page IDs and sections and turns email page links into absolute URLs", () => {
  const page = { id: "newsletter", name: "Newsletter", path: "/newsletter" };
  const defaults = { address: "", email: "", fragment: "#issues", newTab: true };
  const pageLink = saveDestination({ ...defaults, mode: "page", page, keepPageId: true });
  assert.deepEqual(pageLink, { href: "/newsletter#issues", pageId: "newsletter", newTab: true });
  assert.equal(linkedPage(pageLink, [{ ...page, path: "/archive" }]).path, "/archive");
  const emailPage = saveDestination({ ...defaults, mode: "page", page, absolute: true, origin: "https://example.test" });
  assert.equal(emailPage.href, "https://example.test/newsletter#issues");
  assert.equal(saveDestination({ ...defaults, mode: "page", page, absolute: true }), null);
  assert.equal(saveDestination({ ...defaults, mode: "email", email: "team@example.test" }).href, "mailto:team@example.test");
  assert.equal(saveDestination({ ...defaults, mode: "address", address: "#top" }).href, "#top");
  assert.equal(saveDestination({ ...defaults, mode: "address", address: "javascript:alert(1)" }), null);
});

test("the sign-in modal destination opens in place and is available only to website pickers that support it", () => {
  const options = {
    mode: "modal", address: "https://example.test", email: "", fragment: "#old",
    newTab: true, keepPageId: true, page: { id: "page", name: "Page", path: "/page" },
  };
  assert.deepEqual(saveDestination({ ...options, allowSignInModal: true }), {
    href: SIGN_IN_MODAL_HREF, newTab: false,
  });
  assert.equal(saveDestination(options), null);
  assert.equal(saveDestination({ ...options, allowSignInModal: true, absolute: true }), null);
  assert.equal(resolvePageLink(SIGN_IN_MODAL_HREF, undefined, []), SIGN_IN_MODAL_HREF);
});

test("inquiry validation checks required fields, email, URL, select choices and consent independently", () => {
  const fields = [
    ...structuredClone(defaultInquiryFields),
    {
      id: "site",
      type: "url",
      label: "Website",
      placeholder: "",
      required: false,
      width: "half",
      options: [],
    },
    {
      id: "agree",
      type: "checkbox",
      label: "Agreement",
      placeholder: "",
      required: true,
      width: "full",
      options: [],
    },
  ];
  const original = structuredClone(fields);
  const errors = validateInquiry(fields, {
    email: "invalid",
    service: "injected-choice",
    site: "javascript:alert(1)",
    agree: false,
  });
  assert.ok(errors["full-name"]);
  assert.ok(errors.email);
  assert.ok(errors.service);
  assert.ok(errors.site);
  assert.ok(errors.agree);
  assert.deepEqual(
    validateInquiry(fields, {
      "full-name": "A reader",
      email: "reader@example.com",
      service: "Website",
      site: "https://example.com",
      agree: true,
    }),
    {},
  );
  assert.deepEqual(fields, original);
  assert.ok(validateInquiry(fields, { "full-name": "x".repeat(5001) })["full-name"]);
});
test("form definitions preserve stable keys and allow draft edits while rejecting malformed structures", () => {
  assert.ok(validFormFields(defaultInquiryFields));
  assert.ok(validFormFields([]));
  assert.equal(validFormFields([...defaultInquiryFields, defaultInquiryFields[0]]), false);
  assert.equal(validFormFields([{ ...defaultInquiryFields[0], id: 'field"]bad' }]), false);
  assert.equal(validFormFields([{ ...defaultInquiryFields[0], type: "script" }]), false);
  assert.equal(validFormFields([{ ...defaultInquiryFields[0], width: "third" }]), false);
  assert.equal(validFormFields([{ ...defaultInquiryFields[0], options: [5] }]), false);
  assert.ok(validFormFields([{ ...defaultInquiryFields[2], label: "", options: [] }]));
});
test("multi-step forms keep field and choice IDs when steps and labels change", () => {
  const fields = exampleFormFields(defaultFormSteps);
  const [name, interests] = fields;
  const choices = interests.choices;
  assert.ok(validFormFields(fields));
  assert.deepEqual(
    groupFormFields(fields, [...defaultFormSteps].reverse()).map((step) => [
      step.id,
      ...step.fields.map((field) => field.id),
    ]),
    [
      ["interests", interests.id],
      ["name", name.id],
    ],
  );
  assert.deepEqual(groupFormFields(fields, defaultFormSteps.slice(0, 1))[0].fields, fields);
  assert.deepEqual(validateInquiry([name], { [name.id]: "Ada" }), {});
  assert.ok(validateInquiry(fields, { [name.id]: "Ada" })[interests.id]);
  const changed = {
    ...interests,
    minChoices: 2,
    maxChoices: 2,
    choices: [{ ...choices[0], label: "Design" }, ...choices.slice(1)],
  };
  const ids = choices.slice(0, 2).map((choice) => choice.id);
  assert.deepEqual(validateInquiry([changed], { [interests.id]: ids }), {});
  assert.ok(validateInquiry([changed], { [interests.id]: ids.slice(0, 1) })[interests.id]);
  assert.ok(validateInquiry([changed], { [interests.id]: [...ids, choices[2].id] })[interests.id]);
  assert.ok(validateInquiry([changed], { [interests.id]: [ids[0], ids[0]] })[interests.id]);
});
test("reordering and removing form steps keeps existing field assignments and data", () => {
  const [first, second] = defaultFormSteps;
  const empty = { id: "empty", title: "Extra step" };
  const original = [first, second, empty];
  const [name, interests] = exampleFormFields(original);
  const fields = [{ ...name, stepId: undefined }, interests];
  assert.deepEqual(formStepGroups(fields, original).map((step) => step.fields.length), [1, 1, 0]);

  const reordered = [second, first, empty];
  const pinned = fieldsAfterStepChange(fields, original, reordered);
  assert.deepEqual(formStepGroups(pinned, reordered).map((step) => step.fields.map((field) => field.id)), [
    [interests.id], [name.id], [],
  ]);
  const remaining = [first, empty];
  const merged = fieldsAfterStepChange(pinned, reordered, remaining);
  assert.deepEqual(merged.map((field) => field.stepId), [first.id, first.id]);
  assert.deepEqual(merged[1].choices, interests.choices);
  assert.equal(fields[0].stepId, undefined);
});
test("form appearance preserves stage-one defaults and normalizes authored styles", () => {
  const base = defaultFormTheme;
  const chips = normalizeFormChips({
    layout: "grid", columns: 99, iconPlacement: "top", background: "transparent",
    selectedBackground: "url(invalid)", selectedBorderColor: "#FFFFFF",
  }, base);
  assert.equal(chips.columns, 6);
  assert.equal(chips.iconPlacement, "top");
  assert.equal(chips.background, "transparent");
  assert.equal(chips.selectedBackground, normalizeFormChips(undefined, base).selectedBackground);
  assert.equal(chips.selectedBorderColor, "#FFFFFF");
  const navigation = normalizeFormNavigation({
    layout: "spread", back: { borderWidth: 2 }, primary: { background: "#224466", radius: -4 },
  }, base);
  assert.equal(navigation.layout, "spread");
  assert.equal(navigation.back.borderWidth, 2);
  assert.equal(navigation.primary.radius, 0);
  assert.deepEqual(navigation.finish, navigation.primary);
  const finish = normalizeFormNavigation({ primary: { background: "#224466" }, finish: { radius: 8 } }, base);
  assert.equal(finish.finish.background, finish.primary.background);
  assert.equal(finish.finish.radius, 8);
  assert.equal(normalizeFormNavigation(undefined, base).primary.background, base.buttonBackground);
  assert.equal(normalizeFormProgress(undefined, base).mode, "count");
  const progress = normalizeFormProgress({ mode: "segmented", placement: "below", thickness: 100 }, base);
  assert.equal(progress.placement, "below");
  assert.equal(progress.thickness, 18);
});
test("form buttons keep their saved shape until one of the four padding sides is changed", () => {
  const button = (theme) => paddingShorthand(formButtonPadding(normalizeFormTheme(theme)));
  const step = (theme, primary) => paddingShorthand(normalizeFormNavigation({ primary }, normalizeFormTheme(theme)).primary.sides);
  assert.equal(button({}), "14px 21px 14px 21px");
  assert.equal(button({ buttonPadding: 13 }), "13px 19.5px 13px 19.5px");
  assert.equal(step({ buttonPadding: 13 }), "13px 19.5px 13px 19.5px");
  assert.equal(step({}, { paddingX: 30, paddingY: 6 }), "6px 30px 6px 30px");
  assert.equal(paddingShorthand(normalizeFormNavigation(undefined, defaultFormTheme).back.sides), "4px 0px 4px 0px");

  const theme = { buttonPadding: 13, buttonSides: { paddingTop: 2, paddingRight: 30, paddingBottom: 8, paddingLeft: 900 } };
  assert.equal(button(theme), "2px 30px 8px 80px");
  assert.equal(step(theme), "2px 30px 8px 80px");
  assert.equal(step(theme, { paddingX: 12 }), "2px 12px 8px 12px");
});
test("step headings are hidden by default and support independent title and description styles", () => {
  const defaults = normalizeFormStepHeading(undefined, defaultFormTheme);
  assert.equal(defaults.showTitle, false);
  assert.equal(defaults.showDescription, false);

  const heading = normalizeFormStepHeading({
    showTitle: true,
    showDescription: true,
    title: { font: "Georgia", size: 36, color: "#36251E" },
    description: { font: "unlisted", size: 14, lineHeight: 5, color: "invalid" },
  }, defaultFormTheme);
  assert.equal(heading.showTitle, true);
  assert.equal(heading.showDescription, true);
  assert.equal(heading.title.font, "Georgia");
  assert.equal(heading.title.size, 36);
  assert.equal(heading.title.color, "#36251E");
  assert.equal(heading.description.font, "Inherit");
  assert.equal(heading.description.size, 14);
  assert.equal(heading.description.lineHeight, 2.5);
  assert.equal(heading.description.color, defaultFormTheme.labelColor);
});

test("form and process appearance normalize unsafe colours, sizes and variants without mutation", () => {
  const theme = {
    ...defaultFormTheme,
    radius: -5,
    inputHeight: 9000,
    labelColor: "url(javascript:alert(1))",
    gap: NaN,
    buttonAlign: "evil",
  };
  const result = normalizeFormTheme(theme);
  assert.equal(result.radius, 0);
  assert.equal(result.inputHeight, 90);
  assert.equal(result.labelColor, defaultFormTheme.labelColor);
  assert.equal(result.gap, defaultFormTheme.gap);
  assert.equal(result.buttonAlign, "left");
  const options = normalizeProcess({
    ...defaultProcess,
    variant: "invalid",
    markerSize: -1,
    lineWidth: 100,
    lineColor: "red;display:none",
  });
  assert.equal(options.variant, "horizontal");
  assert.equal(options.markerSize, 24);
  assert.equal(options.lineWidth, 6);
  assert.equal(options.lineColor, defaultProcess.lineColor);
  assert.ok(validProcessSteps(defaultProcessSteps));
  assert.equal(validProcessSteps([{ title: "Title", description: 5, icon: "number" }]), false);
  assert.equal(defaultProcess.variant, "horizontal");
  assert.equal(normalizeProcess({ variant: "wave", showNumbers: true }).variant, "horizontal");
  assert.equal(Object.hasOwn(normalizeProcess({ showNumbers: true }), "showNumbers"), false);
  assert.equal(normalizeProcess({ variant: "vertical" }).variant, "vertical");
});
test("custom HTML uses a fixed restrictive policy before authored markup and bounds source sizes", () => {
  const html = customHtmlDocument(
    '<style>body{background:red}</style><script>parent.document.title="changed"</script>',
    "body { color: blue; }",
  );
  assert.match(html, /script-src 'none'/);
  assert.match(html, /form-action 'none'/);
  assert.match(html, /base-uri 'none'/);
  assert.match(html, /default-src 'none'/);
  assert.ok(html.indexOf("Content-Security-Policy") < html.indexOf("<script>"));
  assert.match(html, /body \{ color: blue; \}/);
  assert.doesNotMatch(
    customHtmlDocument("x".repeat(100000) + "TOO_LONG", "y".repeat(30000) + "CSS_TOO_LONG"),
    /TOO_LONG/,
  );
});
test("new builder blocks roundtrip as website documents and are excluded from email schemas", () => {
  const block = (type, id, props) => ({
    type,
    props: { id, name: id, style: {}, ...props },
  });
  const document = {
    root: { props: {} },
    content: [
      block("Form", "form", {
        fields: defaultInquiryFields,
        layout: "stacked",
        theme: defaultFormTheme,
        submitLabel: "Send",
      }),
      block("ProcessSteps", "steps", {
        steps: defaultProcessSteps,
        options: defaultProcess,
      }),
      block("CustomHtml", "html", {
        html: "<p>Test</p>",
        css: "p{color:blue}",
        frameHeight: 300,
        mobileHeight: 600,
      }),
      block("RichText", "text", {
        html: "<p><strong>Highlight</strong></p>",
        accentColor: "#2370D5",
      }),
    ],
  };
  assert.ok(validDocument(JSON.parse(JSON.stringify(document))));
  assert.equal(validDocument(document, true), false);
  const bad = structuredClone(document);
  bad.content[0].props.fields[0].id = "bad key";
  assert.equal(validDocument(bad), false);
  const badHtml = structuredClone(document);
  badHtml.content[2].props.css = "x".repeat(30001);
  assert.equal(validDocument(badHtml), false);
  assert.equal(inspectorControls("CustomHtml", {}).has("typography"), false);
});
import { gridColumns, gridColumnStyles, websiteColumnTracks, websiteColumnWidths } from "../shared/grid.ts";

test("website column overrides keep saved breakpoint counts and normalize customized tracks", () => {
  const legacy = { columns: 4, columnsTablet: 3, columnsMobile: 1 };
  assert.deepEqual(websiteColumnWidths(legacy, undefined, "tablet"), [33.34, 33.33, 33.33]);
  const layout = { desktop: [20, 80], mobile: [40, 60] };
  assert.deepEqual(websiteColumnWidths(legacy, layout, "tablet"), [33.34, 33.33, 33.33]);
  assert.deepEqual(websiteColumnTracks(layout), {
    "--column-tracks": "minmax(0,20fr) minmax(0,80fr)",
    "--column-tracks-tablet": "initial",
    "--column-tracks-mobile": "minmax(0,40fr) minmax(0,60fr)",
  });
});

test("responsive grids support independent desktop, tablet and mobile counts safely", () => {
  const style = { columns: 4, columnsTablet: 2, columnsMobile: 1 };
  assert.deepEqual(gridColumns(style), { desktop: 4, tablet: 2, mobile: 1 });
  assert.deepEqual(gridColumnStyles(style), {
    "--grid-columns": 4,
    "--grid-columns-tablet": 2,
    "--grid-columns-mobile": 1,
  });
  assert.deepEqual(gridColumns({ columns: 3 }), {
    desktop: 3,
    tablet: 2,
    mobile: 1,
  });
  assert.deepEqual(gridColumns({ columns: 2, columnsTablet: 1, columnsMobile: 2 }), {
    desktop: 2,
    tablet: 1,
    mobile: 2,
  });
  assert.deepEqual(
    gridColumns({
      columns: Infinity,
      columnsTablet: -8,
      columnsMobile: "4;display:none",
    }),
    { desktop: 2, tablet: 1, mobile: 1 },
  );
  assert.equal(gridColumns({ columns: 999 }).desktop, 4);
  assert.deepEqual(style, { columns: 4, columnsTablet: 2, columnsMobile: 1 });
});

test("Custom CSS is bounded and can only emit validated page-scoped rules", () => {
  const rules = ".card, .callout::before { color: #123; } @media (hover: hover) { .card:hover { color: white; } }";
  assert.equal(pageCssError(rules), undefined);
  const scoped = scopedPageCss(rules, "website-one");
  assert.ok(scoped.startsWith('@scope ([data-page-css-scope="website-one"])'));
  assert.ok(scoped.includes(rules));
  assert.notEqual(scoped, scopedPageCss(rules, "website-two"));
  for (const css of [
    "}",
    "color: red;",
    "<style>.card{color:red}</style>",
    '@import "external.css";',
    '.card { background: url("https://example.com/image.png"); }',
    '/*# sourceMappingURL=external.map */ .card { color: red; }',
    "x".repeat(MAX_PAGE_CSS_LENGTH + 1),
  ]) {
    assert.ok(pageCssError(css));
    assert.equal(scopedPageCss(css, "website-one"), "");
  }
  const home = { root: { props: {} }, content: [] };
  assert.equal(validDocument(home), true);
  assert.equal(validDocument({ ...home, root: { props: { customCss: rules } } }), true);
  assert.equal(validDocument({ ...home, root: { props: { customCss: 123 } } }), false);
});

test("inserting a section after the About hero clears only adjacency-dependent panel overlap", () => {
  const source = insertionFixture();
  source.content[2].props.id = "about-white-panel";
  source.content[2].props.style = {
    ...source.content[2].props.style,
    marginTop: -64,
    marginTopMobile: -40,
  };
  const inserted = insertSections(
    source,
    [sectionNode("new-section")],
    { afterId: "hero" },
    () => "about-copy",
  );
  assert.equal(inserted.data.content[3].props.style.marginTop, 0);
  assert.equal(inserted.data.content[3].props.style.marginTopMobile, 0);
  assert.equal(source.content[2].props.style.marginTop, -64);
  assert.deepEqual(inserted.data.content[3].props.content, source.content[2].props.content);
});
import {
  queryArticles,
  youtubeId,
  safeWebsiteLink,
  carouselCenteredOrder,
  carouselIndex,
  carouselMoveCount,
  carouselStartIndex,
  carouselWindow,
  isCurrentPageLink,
} from "./queries.ts";
import {
  archiveCount,
  archivePage,
  archiveRows,
  archiveSearchOptions,
  createArchiveView,
  reduceArchiveView,
} from "./archive.ts";
import { placeholderArticles, POST_PLACEHOLDER } from "./placeholder-articles.ts";
import {
  bindDefaultNavigation,
  cloudlinePreviewPages,
  preparePreviewDocument,
  previewHref,
} from "./templates/cloudline/navigation.ts";
import { cloneWebsiteBlocks } from "./document-utils.ts";
import { backgroundStyle, getBackgroundType } from "./background.ts";
import { editorSlotContent } from "../../components/editor/editor-document.ts";
import { layoutSharedFooter } from "./site-part-layout.ts";
import { insertSections, sectionLocations, standaloneSections } from "./section-library.ts";
import {
  inspectorProfiles,
  inspectorControls,
  carouselFieldVisible,
  carouselSettingVisible,
} from "../shared/inspector-controls.ts";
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
  paddingShorthand,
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

test("legacy Cloudline margins retain negative overlap, phone spacing and automatic horizontal centering", () => {
  const style = {
    marginTop: -192,
    marginTopMobile: -72,
    marginBottom: 24,
    outerGutter: true,
  };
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
    marginStyles({
      marginUnit: "px;position:absolute",
      marginTop: NaN,
      marginLeft: Infinity,
    }).marginTop,
    "0px",
  );
  assert.equal(
    marginStyles({
      marginUnit: "px;position:absolute",
      marginTop: NaN,
      marginLeft: Infinity,
    }).marginLeft,
    "0px",
  );
});

test("linked margin edits update every side and unlinked edits leave the other sides unchanged", () => {
  const style = { marginTop: -192, marginTopMobile: -72, align: "center" };
  const linked = {
    ...style,
    ...changeMargin(style, "Top", -12, "desktop", true),
  };
  assert.deepEqual(marginStyles(linked), {
    marginTop: "-12px",
    marginRight: "-12px",
    marginBottom: "-12px",
    marginLeft: "-12px",
  });
  const unlinked = {
    ...linked,
    ...changeMargin(linked, "Right", 0, "desktop", false),
  };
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
  const top = {
    ...phoneUnit,
    ...changeMargin(phoneUnit, "Top", -2, "phone", false),
  };
  const right = { ...top, ...changeMargin(top, "Right", 3, "phone", false) };
  const bottom = {
    ...right,
    ...changeMargin(right, "Bottom", 4, "phone", false),
  };
  const phone = {
    ...bottom,
    ...changeMargin(bottom, "Left", 0, "phone", false),
  };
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
    content: [
      {
        type: "Section",
        props: { id: "footer", style: { padding: 20 }, content: [] },
      },
    ],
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
  const noPhoneOverlap = layoutSharedFooter(footer, {
    ...placement,
    marginTopMobile: 0,
  });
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
test("related articles exclude the current story and prefer its category over newer results", () => {
  const article = (id, category, date, extra = {}) => ({
    id, category, publishedAt: date, publicationId: "publication", status: "published", ...extra,
  });
  const current = article("current", "Ideas", "2026-12-12");
  const same = article("same", "Ideas", "2026-12-10");
  const recent = article("recent", "Culture", "2026-12-13");
  const other = article("other", "Design", "2026-12-11");
  const available = [
    current, same, recent, other,
    article("draft", "Ideas", "2026-12-14", { status: "draft" }),
    article("elsewhere", "Ideas", "2026-12-14", { publicationId: "elsewhere" }),
  ];
  const related = { source: "related", order: "newest", category: "", ids: [], count: 3 };
  assert.deepEqual(queryArticles(available, related, "publication", current), [same, recent, other]);
  assert.deepEqual(queryArticles(available, related, "publication"), [recent, current, other]);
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
  assert.equal(carouselStartIndex(undefined, 5), 0);
  assert.equal(carouselStartIndex(3, 5), 2);
  assert.equal(carouselStartIndex(10, 5), 4);
  assert.equal(carouselStartIndex(3, 0), 0);
  assert.equal(carouselIndex(2, 1, 3, true), 0);
  assert.equal(carouselIndex(0, -1, 3, true), 2);
  assert.equal(carouselIndex(2, 1, 3, false), 2);
  assert.equal(carouselIndex(0, -1, 3, false), 0);
  assert.equal(carouselIndex(0, 1, 0, true), 0);
});
test("carousel arrow movement defaults to one and stays within the available stops", () => {
  assert.equal(carouselMoveCount(undefined, 5), 1);
  assert.equal(carouselMoveCount(0, 5), 1);
  assert.equal(carouselMoveCount(2.9, 5), 2);
  assert.equal(carouselMoveCount(5, 5), 4);
  assert.equal(carouselMoveCount(3, 1), 1);
  assert.equal(carouselIndex(4, carouselMoveCount(2, 5), 5, true), 1);
  assert.equal(carouselIndex(4, carouselMoveCount(2, 5), 5, false), 4);
});
test("infinite centered carousels keep the previous and next cards on either side", () => {
  assert.deepEqual(carouselCenteredOrder(5, 0), [3, 4, 0, 1, 2]);
  assert.deepEqual(carouselCenteredOrder(5, 4), [2, 3, 4, 0, 1]);
  assert.deepEqual(carouselCenteredOrder(4, 3), [2, 3, 0, 1]);
  assert.deepEqual(carouselCenteredOrder(3, 0), [2, 0, 1]);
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
      props: {
        id: "footer",
        part: "footer",
        style: { marginTop: -192, marginTopMobile: -72 },
      },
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
  assert.deepEqual(result.selector, {
    zone: "flywill-white-panel:content",
    index: 1,
  });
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

test("dropping a section template inserts at page level between the shared header and footer", () => {
  const data = insertionFixture();
  const before = structuredClone(data);
  for (const [pageIndex, position] of [[0, 1], [2, 2], [4, 3]]) {
    let sequence = 0;
    const result = insertSections(data, [sectionNode("preset", [sectionNode("child")])], { pageIndex }, () => String(++sequence));
    assert.deepEqual(result.selector, { zone: "root:default-zone", index: position });
    assert.equal(result.data.content[0].props.id, "header");
    assert.equal(result.data.content.at(-1).props.id, "footer");
    assert.equal(result.data.content[position].props.id, result.id);
    assert.deepEqual(result.data.content.find((item) => item.props.id === "flywill-white-panel").props.content,
      data.content[2].props.content);
  }
  assert.deepEqual(data, before);
});

test("a cloned section links to its own descendants without changing a page-bound link", () => {
  const copy = sectionNode("section", [
    { type: "Button", props: { id: "local", style: { url: "#signup" } } },
    { type: "Button", props: { id: "bound", pageId: "contact", style: { url: "#signup" } } },
    sectionNode("form", [], { anchor: "signup" }),
  ]);
  let sequence = 0;
  const [cloned] = cloneWebsiteBlocks([copy], () => String(++sequence));
  const [local, bound, form] = cloned.props.content;
  assert.equal(local.props.style.url, `#${form.props.anchor}`);
  assert.equal(bound.props.style.url, "#signup");
  assert.equal(copy.props.content[0].props.style.url, "#signup");
});

test("section destinations follow stable IDs after reordering and reject stale or shared-part targets", () => {
  const data = insertionFixture();
  data.content[2].props.content.reverse();
  const result = insertSections(data, [sectionNode("new")], { afterId: "latest" }, () => "copy");
  assert.deepEqual(result.selector, {
    zone: "flywill-white-panel:content",
    index: 2,
  });
  for (const id of ["missing", "header", "footer"])
    assert.throws(
      () => insertSections(data, [sectionNode("new")], { afterId: id }),
      /no longer available/,
    );
  assert.throws(() => insertSections(data, [], { end: true }), /Choose a section/);
  assert.throws(
    () =>
      insertSections(data, [{ type: "Text", props: { id: "text" } }], {
        end: true,
      }),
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

test("inspector profiles distinguish widgets sharing the same editor icon", () => {
  const controls = (type) => inspectorControls(type, {});
  assert.equal(controls("Heading").has("headingLevel"), true);
  assert.equal(controls("Text").has("headingLevel"), false);
  assert.equal(controls("Menu").has("text"), false);
  assert.equal(controls("Menu").has("typography"), true);
  assert.equal(controls("Button").has("button"), true);
  assert.equal(controls("SocialLinks").has("button"), false);
  assert.equal(controls("SocialLinks").has("typography"), false);
  assert.equal(controls("Image").has("imageFit"), true);
  assert.equal(controls("Logo").has("imageFit"), false);
  assert.equal(controls("Slide").has("direction"), false);
  assert.equal(controls("Slide").has("gap"), false);
  assert.equal(controls("Container").has("direction"), true);
  assert.equal(controls("SitePart").has("margin"), true);
  for (const key of ["background", "padding", "direction", "position", "typography"])
    assert.equal(controls("SitePart").has(key), false, `shared placement: ${key}`);
  assert.equal(controls("toString").size, 0);
});

test("article widgets are only offered while the article layout is edited", () => {
  const offered = (target) => offeredWebsiteBlocks(WEBSITE_BLOCKS, target).map(({ type }) => type);
  const article = [
    "ArticleBreadcrumbs", "ArticleExcerpt", "ArticleAuthors", "ArticleShare", "ArticleByline",
    "ArticleTitle", "ArticleMeta", "ArticleCover", "ArticleBody",
  ];
  assert.deepEqual(offered("article-template"), WEBSITE_BLOCKS.map(({ type }) => type));
  for (const target of ["page:home", "part:header", "part:footer", "my-account", "sign-in-modal"])
    assert.deepEqual(offered(target), WEBSITE_BLOCKS.map(({ type }) => type).filter((type) => !article.includes(type)));
});

test("website dividers keep their palette colors, independent line overrides and inside padding on reload", () => {
  assert.equal(WEBSITE_BLOCKS.find(({ type }) => type === "Divider").kind, "divider");
  for (const group of ["padding", "background", "typography"]) {
    assert.equal(inspectorControls("Divider", {}).has(group), true);
  }
  assert.equal(inspectorControls("Divider", {}).has("border"), false);
  const desktop = websiteStyle("Divider", {
    dividerWidth: 75, dividerStyle: "dashed", dividerColor: "#2370D5", dividerThickness: 3, paddingTop: 16,
  });
  const patch = changeResponsiveStyle(desktop, "mobile", { dividerStyle: "dotted", dividerWidth: 50, paddingTop: 8 });
  const divider = { type: "Divider", props: { id: "line", name: "Divider", label: "What's next", style: { ...desktop, ...patch } } };
  const page = JSON.parse(JSON.stringify({
    root: { props: {} },
    content: [{ type: "Section", props: { id: "section", style: websiteStyle("Section"), content: [divider] } }],
  }));
  assert.ok(validDocument(page));
  const saved = page.content[0].props.content[0].props;
  const themed = resolveSiteBlockStyle(saved.style, { colors: [{ source: "#2370D5", value: "#963311" }] }, "Divider");
  assert.equal(themed.borderWidth, 0);
  assert.deepEqual(dividerPaint(themed), { pattern: "dashed", width: 75, color: "#963311", thickness: 3 });
  const mobile = resolveResponsiveStyle(themed, "mobile");
  assert.equal(mobile.paddingTop, 8);
  assert.match(renderDivider(saved.label, mobile), /width="50%"[^>]*>/);
  assert.match(renderDivider(saved.label, mobile), /border-top:3px dotted #963311;/);
  assert.match(renderDivider(saved.label, mobile), /What&#39;s next/);
});

test("email inspectors expose only settings supported by the email renderer", () => {
  const emailTypes = Object.keys(inspectorProfiles).filter((type) => type.startsWith("Email"));
  for (const type of ["EmailSection", "EmailContainer", "EmailPostTitle", "EmailDate", "EmailReadingTime", "EmailUnsubscribe"])
    assert.ok(emailTypes.includes(type));
  for (const type of emailTypes) {
    const controls = inspectorControls(type, {
      position: "absolute",
      animation: "fade-left",
    });
    for (const key of ["margin", "height", "position", "motion", "effects", "surface", "imageFit"])
      assert.equal(controls.has(key), false, `${type}: ${key}`);
    assert.equal(controls.has("padding"), type !== "EmailSpacer");
  }
  assert.equal(inspectorControls("EmailImage", {}).has("typography"), false);
  assert.equal(inspectorControls("EmailColumns", {}).has("horizontalAlign"), false);
  assert.equal(inspectorControls("EmailColumns", {}).has("verticalAlign"), true);
  assert.equal(inspectorControls("EmailDivider", {}).has("border"), false);
  assert.equal(inspectorControls("EmailFooter", {}).has("unsubscribe"), true);
});

test("conditional inspector controls retain values across mode changes and saved draft reloads", () => {
  const saved = {
    direction: "Grid",
    columns: 3,
    widthMode: "Fixed",
    width: 300,
    heightMode: "Fixed",
    height: 200,
    position: "absolute",
    top: "12%",
    animation: "fade-left",
    animationDuration: 900,
    marginTop: -192,
  };
  const before = structuredClone(saved);
  const on = inspectorControls("Container", saved);
  for (const key of [
    "columns",
    "fixedWidth",
    "fixedHeight",
    "positionOffsets",
    "zIndex",
    "motionTiming",
  ])
    assert.equal(on.has(key), true, key);
  const hidden = inspectorControls("Container", {
    ...saved,
    direction: "Vertical",
    widthMode: "Fill",
    heightMode: "Hug",
    position: "static",
    animation: "none",
  });
  for (const key of [
    "columns",
    "fixedWidth",
    "fixedHeight",
    "positionOffsets",
    "zIndex",
    "motionTiming",
  ])
    assert.equal(hidden.has(key), false, key);
  assert.deepEqual(saved, before);
  assert.deepEqual(inspectorControls("Container", JSON.parse(JSON.stringify(saved))), on);
  const legacy = inspectorControls("Heading", {
    contentWidth: true,
    outerGutter: true,
  });
  assert.equal(legacy.has("width"), false);
  assert.equal(legacy.has("maxWidth"), false);
  assert.equal(legacy.has("sharedWidth"), true);
  assert.equal(legacy.has("outerGutter"), true);
});

test("carousel fields follow the source and active behaviour without mutating saved settings", () => {
  assert.equal(carouselFieldVisible("dataSource", "posts"), true);
  assert.equal(carouselFieldVisible("dataSource", "videos"), false);
  assert.equal(carouselFieldVisible("dataSource", "custom"), false);
  const settings = {
    autoplay: false,
    interval: 9000,
    layout: "center",
    visible: 4,
    cardRadius: 16,
  };
  const before = structuredClone(settings);
  for (const [source, expected] of [
    ["posts", "query"],
    ["videos", "videos"],
    ["custom", "content"],
  ])
    assert.deepEqual(
      ["query", "videos", "content"].filter((key) => carouselFieldVisible(key, source)),
      [expected],
    );
  assert.equal(carouselSettingVisible("interval", "videos", settings), false);
  assert.equal(
    carouselSettingVisible("interval", "videos", {
      ...settings,
      autoplay: true,
    }),
    true,
  );
  assert.equal(carouselSettingVisible("visible", "posts", settings), false);
  assert.equal(
    carouselSettingVisible("visible", "posts", {
      ...settings,
      layout: "equal",
    }),
    true,
  );
  assert.equal(carouselSettingVisible("visible", "custom", settings), false);
  assert.equal(carouselSettingVisible("layout", "custom", settings), true);
  assert.equal(carouselSettingVisible("infinite", "custom", settings), true);
  assert.equal(carouselSettingVisible("infinite", "posts", settings), false);
  assert.equal(carouselSettingVisible("infinite", "custom", { ...settings, layout: "equal" }), false);
  assert.equal(carouselSettingVisible("loop", "custom", settings), true);
  assert.equal(carouselSettingVisible("loop", "custom", { ...settings, infinite: true }), false);
  assert.equal(carouselSettingVisible("startingSlide", "custom", settings), true);
  assert.equal(carouselSettingVisible("startingSlide", "posts", settings), false);
  assert.equal(carouselSettingVisible("arrowPlacement", "custom", { ...settings, arrows: true }), true);
  assert.equal(carouselSettingVisible("cardRadius", "custom", settings), false);
  assert.deepEqual(settings, before);
});

test("archive rows alternate two and three cards without duplicating or reordering articles", () => {
  const first = placeholderArticles.slice(0, 10);
  const rows = archiveRows(first);
  assert.deepEqual(
    rows.map((row) => row.length),
    [2, 3, 2, 3],
  );
  assert.deepEqual(rows.flat(), first);
  assert.deepEqual(archiveRows([]), []);
  assert.deepEqual(
    archiveRows(first.slice(0, 4)).map((row) => row.length),
    [2, 2],
  );
  const more = archivePage(placeholderArticles, "", 15);
  assert.deepEqual(
    more.rows.map((row) => row.length),
    [2, 3, 2, 3, 2, 3],
  );
  assert.deepEqual(more.rows.flat().slice(0, 10), first);
  assert.equal(new Set(more.rows.flat().map((post) => post.id)).size, 15);
});

test("archive categories filter published query results before display pagination", () => {
  const posts = [
    ...placeholderArticles,
    {
      ...placeholderArticles[0],
      id: "private",
      publicationId: "another",
      category: "Private",
    },
    {
      ...placeholderArticles[0],
      id: "draft",
      status: "draft",
      category: "Draft",
    },
  ];
  const query = {
    source: "latest",
    count: 24,
    order: "newest",
    category: "",
    ids: [],
  };
  const available = queryArticles(posts, query, "flywill");
  const first = archivePage(available, "", 10);
  assert.equal(first.shown, 10);
  assert.equal(first.total, 18);
  assert.equal(first.hasMore, true);
  assert.deepEqual(first.categories, ["AI news", "Guides", "Research", "Tools"]);
  const filtered = archivePage(available, "Tools", 2);
  assert.equal(filtered.shown, 2);
  assert.equal(filtered.total, 5);
  assert.equal(
    filtered.rows.flat().every((post) => post.category === "Tools"),
    true,
  );
  const end = archivePage(available, "", 24);
  assert.equal(end.shown, 18);
  assert.equal(end.hasMore, false);
  const empty = archivePage(available, "Missing", 10);
  assert.equal(empty.total, 0);
  assert.equal(empty.hasMore, false);
  assert.deepEqual(empty.rows, []);
  assert.equal(archiveCount(Number.NaN, 10), 10);
  assert.equal(archiveCount(-5, 10), 1);
  assert.equal(archiveCount(200, 10), 24);
});

test("archive fixtures use one explicit placeholder and consistently dummy content", () => {
  assert.deepEqual([...new Set(placeholderArticles.map((post) => post.image))], [POST_PLACEHOLDER]);
  assert.equal(
    placeholderArticles.every(
      (post) => post.title.startsWith("Dummy article ") && post.author === "Demo author",
    ),
    true,
  );
  assert.equal(new Set(placeholderArticles.map((post) => post.id)).size, 18);
});

test("archive title search combines with category filters before pagination", () => {
  const before = structuredClone(placeholderArticles);
  const first = archivePage(placeholderArticles, "", 2, "  WORLD   of AI  ");
  assert.equal(first.total, 3);
  assert.deepEqual(
    first.rows.flat().map((post) => post.id),
    ["dummy-article-1", "dummy-article-7"],
  );
  assert.equal(first.hasMore, true);
  const filtered = archivePage(placeholderArticles, "AI news", 10, "world of ai");
  assert.deepEqual(
    filtered.rows.flat().map((post) => post.id),
    ["dummy-article-1", "dummy-article-13"],
  );
  assert.equal(filtered.hasMore, false);
  assert.deepEqual(filtered.categories, ["AI news", "Guides", "Research", "Tools"]);
  assert.equal(archivePage(placeholderArticles, "", 10, "[no such article]").total, 0);
  assert.equal(archivePage(placeholderArticles, "", 10, "Tools").total, 0);
  assert.deepEqual(
    archivePage(placeholderArticles, "", 10, "   "),
    archivePage(placeholderArticles, "", 10),
  );
  assert.deepEqual(placeholderArticles, before);
});

test("search changes and clearing restart Load more while retaining the selected category", () => {
  const settings = { initialCount: 2, batchSize: 1 };
  let view = createArchiveView(settings.initialCount);
  view = reduceArchiveView(view, { type: "more", total: 18 }, settings);
  assert.equal(view.limit, 3);
  view = reduceArchiveView(view, { type: "search", value: "world of ai" }, settings);
  assert.equal(view.limit, 2);
  let page = archivePage(placeholderArticles, view.category, view.limit, view.search);
  assert.equal(page.shown, 2);
  view = reduceArchiveView(view, { type: "more", total: page.total }, settings);
  assert.equal(
    archivePage(placeholderArticles, view.category, view.limit, view.search).hasMore,
    false,
  );
  const previous = view;
  view = reduceArchiveView(view, { type: "category", value: "AI news" }, settings);
  assert.equal(view.search, "world of ai");
  assert.equal(view.limit, 2);
  assert.equal(previous.category, "");
  view = reduceArchiveView(view, { type: "search", value: "" }, settings);
  assert.deepEqual(view, { category: "AI news", search: "", limit: 2 });
  page = archivePage(placeholderArticles, view.category, view.limit, view.search);
  assert.equal(page.total, 5);
  assert.equal(page.hasMore, true);
});

test("legacy archive search defaults do not replace an explicitly disabled setting", () => {
  const legacy = { initialCount: 5, gap: 16 };
  assert.deepEqual(archiveSearchOptions(legacy), {
    enabled: true,
    placeholder: "Search articles…",
  });
  assert.equal(legacy.showSearch, undefined);
  const saved = {
    ...legacy,
    showSearch: false,
    searchPlaceholder: "Find a story",
  };
  assert.deepEqual(archiveSearchOptions(saved), {
    enabled: false,
    placeholder: "Find a story",
  });
  assert.equal(archiveSearchOptions({ searchPlaceholder: "" }).placeholder, "");
  assert.deepEqual(saved, {
    initialCount: 5,
    gap: 16,
    showSearch: false,
    searchPlaceholder: "Find a story",
  });
});

test("menu page state follows the current page rather than the first menu item", () => {
  assert.equal(isCurrentPageLink("/newsletter", "/newsletter"), true);
  assert.equal(isCurrentPageLink("/", "/newsletter"), false);
  assert.equal(isCurrentPageLink("/newsletter/?category=Tools", "/newsletter"), true);
  assert.equal(isCurrentPageLink("/#academy", "/"), false);
  assert.equal(isCurrentPageLink("#subscribe", "/newsletter"), false);
  assert.equal(isCurrentPageLink("//example.com/newsletter", "/newsletter"), false);
});

test("template preview links stay within completed default pages and preserve anchors", () => {
  assert.equal(previewHref("/"), "/templates/cloudline");
  assert.equal(
    previewHref("/newsletter?category=Tools#top"),
    "/templates/cloudline/newsletter?category=Tools#top",
  );
  assert.equal(previewHref("/templates/cloudline/newsletter/"), "/templates/cloudline/newsletter");
  assert.equal(previewHref("#home"), "/templates/cloudline");
  assert.equal(previewHref("#academy"), "/templates/cloudline#academy");
  assert.equal(previewHref("#subscribe"), "#subscribe");
  assert.equal(previewHref("/about"), "/templates/cloudline/about");
  assert.equal(previewHref("//example.com/newsletter"), "#");
  assert.equal(previewHref("https://example.com/newsletter"), "https://example.com/newsletter");
  assert.equal(previewHref("mailto:hello@example.com"), "mailto:hello@example.com");
});

test("default preview preparation copies the template and only rewrites navigation", () => {
  const original = {
    root: { props: { title: "Original template" } },
    content: [
      {
        type: "Container",
        props: {
          id: "header",
          style: { background: "#FFFFFF" },
          content: [
            {
              type: "Logo",
              props: {
                id: "logo",
                href: "#home",
                src: "/templates/cloudline/brand/logo.svg",
                style: {},
              },
            },
            {
              type: "Menu",
              props: {
                id: "menu",
                style: {},
                items: [
                  { label: "Home", href: "#home" },
                  { label: "Newsletter", href: "#latest" },
                  { label: "AI Academy", href: "#academy" },
                  { label: "About", href: "#footer" },
                  { label: "Docs", href: "https://example.com" },
                ],
              },
            },
          ],
        },
      },
      {
        type: "Button",
        props: {
          id: "all",
          style: { url: "/newsletter", label: "View all articles" },
        },
      },
      {
        type: "Posts",
        props: {
          id: "posts",
          style: {},
          query: { count: 10 },
          archive: { initialCount: 10 },
        },
      },
    ],
  };
  const before = structuredClone(original);
  const preview = preparePreviewDocument(original);
  assert.deepEqual(original, before);
  const children = preview.content[0].props.content;
  assert.equal(children[0].props.href, "/templates/cloudline");
  assert.equal(children[0].props.src, before.content[0].props.content[0].props.src);
  assert.deepEqual(children[1].props.items[1], {
    label: "Newsletter",
    href: "",
    pageId: "newsletter",
  });
  assert.equal(
    cloudlinePreviewPages.find((page) => page.id === children[1].props.items[1].pageId).path,
    "/templates/cloudline/newsletter",
  );
  assert.deepEqual(children[1].props.items[2], {
    label: "AI Academy",
    href: "#academy",
    pageId: "home",
  });
  assert.equal(
    cloudlinePreviewPages.some((page) => page.id === children[1].props.items[3].pageId),
    true,
  );
  assert.equal(preview.content[1].props.style.url, "/templates/cloudline/newsletter");
  assert.deepEqual(preview.content[2], before.content[2]);
  preview.content[2].props.archive.initialCount = 5;
  assert.equal(original.content[2].props.archive.initialCount, 10);
  const authored = [
    {
      type: "Menu",
      props: {
        id: "custom",
        items: [{ label: "Newsletter", href: "https://custom.example.com" }],
      },
    },
  ];
  bindDefaultNavigation(authored);
  assert.equal(authored[0].props.items[0].href, "https://custom.example.com");
  assert.equal(authored[0].props.items[0].pageId, undefined);
});

test("shared footer clearance follows independently authored tablet/mobile margins and leaves the source untouched", () => {
  const footer = {
    root: { props: {} },
    content: [
      {
        type: "Section",
        props: { id: "footer", style: { paddingTop: 24 }, content: [] },
      },
    ],
  };
  const before = structuredClone(footer);
  const placement = {
    marginTop: -64,
    responsive: { tablet: { marginTop: -32 }, mobile: { marginTop: 0 } },
  };
  const resolved = layoutSharedFooter(footer, placement);
  assert.deepEqual(resolved.content[0].props.style.paddingTopOverlap, {
    value: 64,
    unit: "px",
  });
  assert.deepEqual(resolved.content[0].props.style.paddingTopTabletOverlap, {
    value: 32,
    unit: "px",
  });
  assert.deepEqual(resolved.content[0].props.style.paddingTopMobileOverlap, {
    value: 0,
    unit: "px",
  });
  assert.deepEqual(footer, before);
});

import { responsivePresentation } from "./responsive-presentation.ts";
import { boxStyle } from "./box-style.ts";
import { defaultBlockStyle } from "../../components/editor/mock-data.ts";
const responsiveFixture = () => ({
  ...defaultBlockStyle({ id: "test", name: "Test", kind: "section" }),
  padding: 24,
  fontSize: 40,
  direction: "Vertical",
  columns: 4,
});

test("text gradients follow device overrides and select text with a readable fill", () => {
  const style = {
    ...responsiveFixture(),
    textGradient: true,
    textGradientStart: "#D5D5D5",
    textGradientEnd: "#FFFFFF",
    responsive: {
      tablet: { textGradient: false },
      mobile: { textGradient: true, textGradientStart: "#223344" },
    },
  };
  const { variables } = responsivePresentation(style);
  assert.equal(variables["--block-text-gradient-image"], "linear-gradient(to bottom, #D5D5D5, #FFFFFF)");
  assert.equal(variables["--rt-text-gradient-image"], "none");
  assert.equal(variables["--rt-text-gradient-fill"], "currentColor");
  assert.equal(variables["--rm-text-gradient-image"], "linear-gradient(to bottom, #223344, #FFFFFF)");
  assert.equal(variables["--rm-text-gradient-selection-ink"], "#151515");
  assert.match(variables["--rm-text-gradient-selection"], /#223344/);
});

test("new shared-width containers fit inside padded parents without changing legacy drafts", () => {
  const legacy = { ...responsiveFixture(), contentWidth: true };
  const modern = {
    ...legacy,
    styleVersion: 2,
    responsive: { mobile: { padding: 16 } },
  };
  const before = structuredClone(modern);
  assert.equal(
    boxStyle(legacy).width,
    "calc(100cqw - clamp(var(--site-gutter, 24px), 8cqw, 100px) * 2)",
  );
  assert.equal(
    boxStyle(modern).width,
    "min(100%, calc(100cqw - clamp(var(--site-gutter, 24px), 8cqw, 100px) * 2))",
  );
  for (const device of ["desktop", "tablet", "mobile"])
    assert.match(boxStyle(resolveResponsiveStyle(modern, device)).width, /^min\(100%, calc\(/);
  assert.equal(
    boxStyle({ ...modern, contentWidth: false, widthMode: "Fixed", width: 240 }).width,
    "min(100%, 240px)",
  );
  assert.deepEqual(modern, before);
});
test("responsive presentation emits nothing for untouched legacy styles", () => {
  assert.deepEqual(
    responsivePresentation({
      ...responsiveFixture(),
      paddingTopMobile: 0,
      columnsTablet: 2,
    }),
    { variables: {}, attributes: {} },
  );
});
test("per-side borders preserve legacy widths and participate in responsive inheritance", () => {
  const base = {
    ...responsiveFixture(),
    borderWidth: 3,
    borderTopWidth: 0,
    borderRightWidth: 1,
    responsive: {
      tablet: { borderWidth: 2, borderLeftWidth: 0 },
      mobile: { borderBottomWidth: 0, borderColor: "#112233" },
    },
  };
  assert.equal(boxStyle({ ...responsiveFixture(), borderWidth: 3 }).borderWidth, "3px");
  assert.equal(boxStyle(base).borderWidth, "0px 1px 3px 3px");
  const { variables, attributes } = responsivePresentation(base);
  assert.equal(variables["--rt-border-width"], "2px 2px 2px 0px");
  assert.equal(variables["--rm-border-width"], "2px 2px 0px 0px");
  assert.equal(variables["--rm-border-color"], "#112233");
  assert.match(attributes["data-responsive-mobile"], /border-width/);
});

test("responsive presentation resolves tablet/mobile CSS with zero spacing and typography", () => {
  const source = {
    ...responsiveFixture(),
    responsive: {
      tablet: { paddingTop: 0, fontSize: 28, letterSpacing: 0 },
      mobile: { fontSize: 18 },
    },
  };
  const result = responsivePresentation(source);
  assert.equal(result.variables["--rt-padding-top"], "0px");
  assert.equal(result.variables["--rm-padding-top"], "0px");
  assert.equal(result.variables["--rt-font-size"], "28px");
  assert.equal(result.variables["--rm-font-size"], "18px");
  assert.match(result.attributes["data-responsive-mobile"], /font-size/);
});
test("editing unrelated responsive properties preserves mixed legacy spacing units", () => {
  const source = {
    ...responsiveFixture(),
    paddingUnit: "rem",
    paddingTop: 3,
    paddingBottom: 2,
    paddingBottomMobile: 8,
    paddingUnitMobile: "px",
    responsive: { tablet: { fontSize: 28 } },
  };
  const result = responsivePresentation(source);
  assert.equal(result.variables["--rm-padding-top"], undefined);
  assert.equal(result.variables["--rm-padding-bottom"], undefined);
  const changed = {
    ...source,
    ...changeResponsiveStyle(source, "desktop", { paddingTop: 4 }),
  };
  const next = responsivePresentation(changed);
  assert.equal(next.variables["--rm-padding-top"], "4rem");
  assert.equal(next.variables["--rm-padding-bottom"], "8px");
});
test("background images, removal, column layout and safe image sources render per device", () => {
  const source = {
    ...responsiveFixture(),
    backgroundType: "image",
    backgroundImage: "/desktop.svg",
    responsive: {
      tablet: {
        backgroundImage: "/tablet.svg",
        direction: "Horizontal",
        columns: 2,
      },
      mobile: { backgroundImage: "", direction: "Grid", columns: 1 },
    },
  };
  const result = responsivePresentation(source);
  assert.equal(result.variables["--rt-media-image"], 'url("/tablet.svg")');
  assert.equal(result.variables["--rm-media-image"], "none");
  assert.equal(result.variables["--rt-slot-direction"], "row");
  assert.equal(result.variables["--rm-slot-display"], "grid");
  assert.equal(result.variables["--rm-slot-columns"], "repeat(1,minmax(0,1fr))");
  const unsafe = responsivePresentation({
    ...source,
    responsive: { mobile: { backgroundImage: "javascript:alert(1)" } },
  });
  assert.equal(unsafe.variables["--rm-media-image"], "none");
});

test("legacy phone width keeps its own default width and removes the desktop maximum after tablet edits", () => {
  const fixed = {
    ...responsiveFixture(),
    width: 800,
    maxWidth: 500,
    widthModeMobile: "Fixed",
    responsive: { tablet: { widthMode: "Fill" } },
  };
  const result = responsivePresentation(fixed);
  assert.equal(result.variables["--rm-width"], "min(100%, 320px)");
  assert.equal(result.variables["--rm-max-width"], "none");
  const phone = responsivePresentation({
    ...fixed,
    widthModeMobile: "Fill",
    widthMobile: 200,
  });
  assert.equal(phone.variables["--rm-width"], "100%");
});

test("flex distributes content and grid aligns items independently across devices", () => {
  const style = {
    ...responsiveFixture(),
    direction: "Vertical",
    alignItems: "start",
    justifyContent: "space-between",
    responsive: {
      tablet: { direction: "Grid", justifyItems: "center", alignItems: "end" },
      mobile: { direction: "Vertical", justifyContent: "space-evenly" },
    },
  };
  const base = responsiveLayoutVariables(style);
  assert.equal(base["--slot-justify-content"], "space-between");
  assert.equal(base["--slot-grow"], 1);
  assert.equal(base["--slot-align"], "start");
  const { variables } = responsivePresentation(style);
  assert.equal(variables["--rt-slot-align"], "end");
  assert.equal(variables["--rt-slot-justify-items"], "center");
  assert.equal(variables["--rt-slot-justify-content"], "normal");
  assert.equal(variables["--rt-slot-grow"], 1);
  assert.equal(variables["--rm-slot-justify-items"], "normal");
  assert.equal(variables["--rm-slot-justify-content"], "space-evenly");
  const legacy = responsiveLayoutVariables({ direction: "Horizontal", contentAlign: "right" });
  assert.equal(legacy["--slot-align"], "flex-end");
  assert.equal(legacy["--slot-grow"], 0);
});

test("switching only the responsive direction to Grid emits a real column layout", () => {
  const source = {
    ...responsiveFixture(),
    responsive: { tablet: { direction: "Grid" } },
  };
  const result = responsivePresentation(source);
  assert.match(result.attributes["data-responsive-tablet"], /slot-columns/);
  assert.equal(result.variables["--rt-slot-columns"], "repeat(2,minmax(0,1fr))");
  assert.equal(result.variables["--rm-slot-display"], "grid");
  assert.equal(result.variables["--rm-slot-columns"], "repeat(1,minmax(0,1fr))");
});

import {
  usesLegacyWidgetStyles,
  menuThemeVariables,
  subscribeThemeVariables,
  normalizeMenuTheme,
  normalizeSubscribeTheme,
  resolveSubscribeLayout,
  imageObjectFit,
} from "./widget-style.ts";

test("position controls preserve CSS zero offsets, empty values and responsive inheritance", () => {
  const legacy = {
    ...responsiveFixture(),
    position: "absolute",
    top: "0",
    right: "0px",
    bottom: "auto",
    left: "",
  };
  const before = structuredClone(legacy);
  assert.equal(boxStyle(legacy).top, "0");
  assert.equal(boxStyle(legacy).right, "0px");
  assert.equal(boxStyle(legacy).bottom, "auto");
  assert.equal(boxStyle(legacy).left, undefined);
  assert.equal(boxStyle({ ...legacy, styleVersion: 2 }).top, "0");
  assert.equal(boxStyle({ ...legacy, top: "-12px" }).top, "-12px");
  const responsive = responsivePresentation({
    ...legacy,
    responsive: { tablet: { top: "0px", left: "0px" }, mobile: { right: "0px", bottom: "0px" } },
  });
  assert.equal(responsive.variables["--rt-top"], "0px");
  assert.equal(responsive.variables["--rm-left"], "0px");
  assert.equal(responsive.variables["--rm-right"], "0px");
  assert.equal(responsive.variables["--rm-bottom"], "0px");
  assert.deepEqual(legacy, before);
});

test("article and image fit choices share the same responsive behavior", () => {
  assert.equal(imageObjectFit("Original"), "none");
  assert.equal(imageObjectFit("Contain"), "contain");
  assert.equal(imageObjectFit("Cover"), "cover");
  assert.equal(imageObjectFit(undefined), "cover");
  const source = {
    ...responsiveFixture(),
    fit: "Cover",
    responsive: { tablet: { fit: "Contain" }, mobile: { fit: "Original" } },
  };
  const result = responsivePresentation(source);
  assert.equal(result.variables["--rt-image-fit"], "contain");
  assert.equal(result.variables["--rm-image-fit"], "none");
});

test("article breadcrumbs follow owned template pages and customized URLs", () => {
  const pages = [
    { id: "owned-home", templatePageId: "home", path: "/" },
    { id: "owned-archive", templatePageId: "newsletter", path: "/stories" },
    { id: "newsletter", path: "/legacy-stories" },
  ];
  const before = structuredClone(pages);
  assert.equal(templatePagePath("home", pages), "/");
  assert.equal(templatePagePath("newsletter", pages), "/stories");
  assert.equal(
    templatePagePath("newsletter", [{ id: "newsletter", path: "/archive" }]),
    "/archive",
  );
  assert.equal(templatePagePath("newsletter"), "/newsletter");
  assert.equal(templatePagePath("home"), "/");
  assert.equal(
    templatePagePath("newsletter", [{ id: "newsletter", path: "javascript:alert(1)" }]),
    "#",
  );
  assert.deepEqual(pages, before);
});
test("subscription layouts adapt new forms while preserving old and compact inline forms", () => {
  assert.equal(resolveSubscribeLayout(undefined), "auto");
  assert.equal(resolveSubscribeLayout("auto", true), "inline");
  assert.equal(resolveSubscribeLayout(undefined, true), "inline");
  assert.equal(resolveSubscribeLayout("auto", false, true), "inline");
  assert.equal(resolveSubscribeLayout("stacked", true), "stacked");
  assert.equal(resolveSubscribeLayout("inline"), "inline");
  assert.equal(resolveSubscribeLayout("invalid"), "auto");
});
test("old widget styles retain compatibility without rewriting their saved data", () => {
  const old = { fontSize: 24, responsive: { mobile: { fontSize: 18 } } };
  const before = structuredClone(old);
  assert.equal(usesLegacyWidgetStyles(old), true);
  assert.equal(usesLegacyWidgetStyles({ ...old, styleVersion: 1 }), true);
  assert.equal(usesLegacyWidgetStyles({ ...old, styleVersion: 2 }), false);
  assert.deepEqual(old, before);
  assert.deepEqual(menuThemeVariables(undefined, true), {});
  assert.deepEqual(subscribeThemeVariables({}, false, true), {});
});
test("new rows stack naturally on mobile and keep their configured gap and child sizing", () => {
  const source = {
    ...responsiveFixture(),
    styleVersion: 2,
    direction: "Horizontal",
    gap: 37,
  };
  const before = structuredClone(source);
  const result = responsivePresentation(source);
  assert.equal(result.variables["--rm-slot-direction"], "column");
  assert.equal(result.variables["--rm-slot-child-flex"], "0 0 auto");
  assert.equal(result.variables["--rm-slot-gap"], undefined);
  assert.equal(result.variables["--rm-max-width"], undefined);
  assert.deepEqual(source, before);
  const authored = {
    ...source,
    responsive: { mobile: { direction: "Horizontal", gap: 29 } },
  };
  const overrides = responsivePresentation(authored);
  assert.equal(overrides.variables["--rm-slot-direction"], "row");
  assert.equal(overrides.variables["--rm-slot-gap"], "29px");
});
test("new menu/form appearance is configurable and legacy widgets only apply explicitly authored fields", () => {
  assert.equal(menuThemeVariables({ gap: 36, hoverColor: "#115533" })["--menu-gap"], "36px");
  assert.equal(menuThemeVariables({ gap: 0 }, true)["--menu-gap"], "0px");
  assert.equal(menuThemeVariables({ gap: 0 }, true)["--menu-popup-radius"], undefined);
  const variables = subscribeThemeVariables({
    buttonBackground: "#114488",
    buttonRadius: 6,
    inputSize: 18,
    buttonSize: 16,
  });
  assert.equal(variables["--subscribe-button-background"], "#114488");
  assert.equal(variables["--subscribe-button-radius"], "6px");
  assert.equal(variables["--subscribe-input-size"], "18px");
  assert.equal(subscribeThemeVariables({}, true)["--subscribe-input-size"], "12px");
  assert.deepEqual(subscribeThemeVariables({ buttonRadius: 0 }, false, true), {
    "--subscribe-button-radius": "0px",
  });
});
test("widget appearance normalizes invalid colours/lengths and rejects CSS injection", () => {
  const menu = normalizeMenuTheme({
    gap: Infinity,
    popupRadius: -100,
    hoverColor: "red;position:fixed",
    popupBackground: "url(javascript:alert(1))",
  });
  assert.equal(menu.gap, 20);
  assert.equal(menu.popupRadius, 0);
  assert.equal(menu.hoverColor, "#2370D5");
  assert.equal(menu.popupBackground, "#EEF7FF");
  const form = normalizeSubscribeTheme({
    radius: 10000,
    inputSize: 2,
    buttonSize: NaN,
    buttonColor: "#123456",
  });
  assert.equal(form.radius, 200);
  assert.equal(form.inputSize, 8);
  assert.equal(form.buttonSize, 14);
  assert.equal(form.buttonColor, "#123456");
});

const websiteCatalog = ["aera", "avenue", "cloudline", "daily-edit", "forma", "journia", "logoipsum", "noma", "veeera"].map((key) =>
  JSON.parse(readFileSync(new URL(`../../../../api/prisma/catalog/${key}.json`, import.meta.url), "utf8")));
const catalogBlocks = (value) => value && typeof value === "object"
  ? [...(value.props?.style ? [value] : []), ...Object.values(value).flatMap(catalogBlocks)] : [];

test("no website text is under 12px, or 11px for short capital labels", () => {
  const sheets = ["website-blocks", "team-carousel"].map((file) =>
    [file, readFileSync(new URL(`./${file}.module.css`, import.meta.url), "utf8")]);
  for (const { key, website } of websiteCatalog)
    for (const css of new Set(website.pages.map(({ data }) => data.root.props.customCss ?? ""))) sheets.push([key, css]);
  for (const [file, css] of sheets) {
    postcss.parse(css).walkDecls("font-size", ({ value, parent }) => {
      // The editor's own controls are not part of a website.
      if (/\.(editPart|queryFields)\b/.test(parent.selector)) return;
      const smallest = Number(value.match(/^(?:clamp\(|var\([^,]+, )?([\d.]+)px/)?.[1] ?? 12);
      const capitals = parent.nodes.some(({ prop, value }) => prop === "text-transform" && value === "uppercase");
      assert.ok(smallest >= (capitals ? 11 : 12), `${file}: ${parent.selector} is ${value}`);
    });
  }
  for (const { key, website } of websiteCatalog) {
    for (const { props } of catalogBlocks(website)) {
      const { fontSize, responsive } = props.style;
      const words = props.text ?? props.label ?? props.style.label ?? "";
      const limit = words && words === words.toUpperCase() ? 11 : 12;
      for (const size of [fontSize, responsive?.tablet?.fontSize, responsive?.mobile?.fontSize])
        assert.ok(size === undefined || size >= limit, `${key}: ${props.name} is ${size}px`);
    }
  }
});

test("every post in a template's archive can be reached", () => {
  for (const { key, website } of websiteCatalog) {
    for (const { type, props } of catalogBlocks(website)) {
      if (type !== "Posts" || !["alternating", "archive-grid"].includes(props.layout)) continue;
      const { initialCount, showLoadMore } = props.archive;
      assert.ok(showLoadMore || initialCount >= props.query.count, `${key}: ${props.name} hides posts`);
    }
  }
});

test("template article lists do not depend on a category the publication may not have", () => {
  for (const { key, website } of websiteCatalog) {
    for (const { props } of catalogBlocks(website)) assert.ok(!props.query?.category, `${key}: ${props.name}`);
  }
});

test("each section of Avenue's home page has its own heading", () => {
  const { website } = websiteCatalog.find(({ key }) => key === "avenue");
  const headings = catalogBlocks(website.pages.find(({ path }) => path === "/").data)
    .filter(({ type, props }) => type === "Heading" && props.level === "h2").map(({ props }) => props.text);
  assert.ok(headings.includes("Latest articles"));
  assert.equal(new Set(headings).size, headings.length);
});

test("background photos wait until their section is near the screen", () => {
  const found = { "content-visibility": [], "background-image": [] };
  postcss.parse(readFileSync(new URL("./website-blocks.module.css", import.meta.url), "utf8")).walkDecls((declaration) => {
    const { selector } = declaration.parent;
    if (selector?.includes(".backgroundMedia")) found[declaration.prop]?.push([selector, declaration.value]);
  });
  // A browser skips what is inside a far-away "content-visibility: auto" box, but still loads the box's own background.
  assert.deepEqual(found["content-visibility"], [[".backgroundMedia", "auto"]]);
  assert.equal(found["background-image"].length, 4);
  for (const [selector] of found["background-image"]) assert.match(selector, /\.backgroundMedia::before$/);
});

test("a crowded phone header keeps its menu button in reach", () => {
  const css = postcss.parse(readFileSync(new URL("./website-blocks.module.css", import.meta.url), "utf8"));
  const rules = [];
  css.walkAtRules("container", (container) => {
    if (/max-width:\s*620px/.test(container.params)) container.walkRules((rule) => rules.push(rule));
  });
  const declares = (selector, prop, value) => rules.some((rule) => rule.selector.includes(selector)
    && rule.nodes.some((node) => node.prop === prop && node.value === value));
  assert.ok(declares('.block:has(> .menu[data-layout="horizontal"])', "min-width", "min-content"));
  assert.ok(declares(".buttonIcon + .buttonLabel", "flex-shrink", "1"));
});

test("the Logoipsum headline and the Aera photos stay clear of what is next to them", () => {
  const find = (key, test) => catalogBlocks(websiteCatalog.find((entry) => entry.key === key).website).filter(({ props }) => test(props));
  const [headline] = find("logoipsum", ({ name }) => name === "About the newsletter heading");
  // The headline sits over the first of three columns, so it may use less than a third of the row.
  assert.equal(headline.props.style.position, "absolute");
  assert.ok(headline.props.style.widthMode !== "Fixed" && parseFloat(headline.props.style.right) > 66.6);

  const [statement] = find("aera", ({ name }) => name === "About Aera");
  const { content, style } = statement.props;
  const photos = content.filter(({ props }) => props.style.cssClass === "aera-note-photo");
  assert.equal(photos.length, 4);
  for (const { props: { style: photo } } of photos) {
    // The photos are tilted by up to 12 degrees, which makes them about 9px taller on each side.
    const edge = parseFloat(photo.top ?? photo.bottom) + photo.height + 9;
    assert.match(photo.top ?? photo.bottom, /px$/);
    assert.ok(edge < (photo.top ? style.paddingTop : style.paddingBottom), `${edge}px`);
  }
});
