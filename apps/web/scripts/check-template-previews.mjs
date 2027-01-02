import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const build = join(process.cwd(), ".next");
const manifest = JSON.parse(readFileSync(join(build, "prerender-manifest.json"), "utf8"));
const previewRoutes = Object.entries(manifest.routes).filter(
  ([path, route]) => route.srcRoute === "/templates/[template]/[[...path]]" && !path.includes("["),
);
assert.ok(previewRoutes.length, "Run a production build before checking the template previews.");

const verified = new Set();
for (const [path] of previewRoutes) {
  const html = readFileSync(join(build, "server/app", path + ".html"), "utf8");
  const markup = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  assert.match(markup, /<main\b[\s\S]*<h[12]\b/i, `${path} should prerender its content`);
  // Article cards load their pictures as readers reach them. Only Avenue's large first card loads with the page.
  const atOnce = (markup.match(/<img\b[^>]*postImage[^>]*>/g) ?? []).filter((image) => !image.includes('loading="lazy"'));
  assert.equal(atOnce.length, path === "/templates/avenue" ? 1 : 0, `${path}: article pictures that load at once`);
  if (path === "/templates/avenue") {
    assert.match(markup, /Beyond<\/em> the<br\s*\/?\s*>ordinary\./);
    assert.match(markup, /data-carousel-layout="arc"/);
    assert.match(markup, /href="\/templates\/avenue\/articles\/demo-art-of-seeing-differently"/);
  }
  if (path === "/templates/avenue" || path.startsWith("/templates/avenue/")) {
    assert.match(markup, /Subscribe to our newsletter<br\s*\/?\s*>and stay up to date with<br\s*\/?\s*>what matters\./);
    for (const corner of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
      assert.ok(markup.includes(`/template-images/avenue/signup/${corner}.webp`), `${path}: ${corner} signup photos`);
    }
  }
  if (path === "/templates/avenue/articles/demo-art-of-seeing-differently") {
    assert.match(markup, /<h1[^>]*>The art of seeing things differently<\/h1>/);
    assert.match(markup, /\/demo-content\/articles\/gallery-interior\.webp/);
    assert.match(markup, /Demo article\./);
  }
  if (path === "/templates/daily-edit") {
    assert.match(markup, /<h1[^>]*>The sharper way to start your day<\/h1>/);
    assert.match(markup, /data-layout="lead-list"/);
    assert.match(markup, /href="\/templates\/daily-edit\/articles\/demo-art-of-seeing-differently"/);
    assert.match(markup, /Good mornings start with a good read\./);
  }
  if (path === "/templates/daily-edit/newsletter") {
    assert.match(markup, /Every issue, all in one place/);
    assert.match(markup, /data-columns="2"/);
    assert.match(markup, /data-columns="3"/);
    assert.match(markup, /Search articles/);
    assert.match(markup, /Load more/);
  }
  if (path === "/templates/daily-edit/articles/demo-art-of-seeing-differently") {
    assert.match(markup, /<h1[^>]*>The art of seeing things differently<\/h1>/);
    assert.match(markup, /\/demo-content\/articles\/gallery-interior\.webp/);
    assert.match(markup, /Demo article\./);
    assert.match(markup, /More from past issues/);
  }
  verified.add(path);
}

for (const template of ["aera", "avenue", "cloudline", "daily-edit", "forma", "journia", "logoipsum", "noma", "veeera"]) {
  const home = `/templates/${template}`;
  assert.ok(verified.has(home), home);
  assert.ok(
    [...verified].some((path) => path.startsWith(home + "/articles/demo-")),
    home,
  );
}
assert.ok(verified.has("/templates/cloudline/articles/dummy-article-1"));
const veeeraArticle = "/templates/veeera/articles/demo-small-ideas-big-difference";
const previewMarkup = (path) => readFileSync(join(build, "server/app", path + ".html"), "utf8")
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
assert.match(previewMarkup("/templates/veeera"), /Better Ideas\./);
assert.ok(previewMarkup("/templates/veeera/newsletter").includes('href="' + veeeraArticle + '"'));
assert.match(previewMarkup(veeeraArticle), /<h1\b[^>]*>Small ideas that make a big difference<\/h1>/);
const journiaArticle = "/templates/journia/articles/demo-art-of-seeing-differently";
assert.match(previewMarkup("/templates/journia"), /<h1\b[^>]*>Ideas that shape<br\s*\/?\s*>our world\.<\/h1>/);
const journiaArchive = previewMarkup("/templates/journia/newsletter");
assert.match(journiaArchive, /data-columns="3"/);
assert.match(journiaArchive, /data-overlay="true"/);
assert.ok(journiaArchive.includes('href="' + journiaArticle + '"'));
assert.match(journiaArchive, /Load more/);
assert.match(previewMarkup(journiaArticle), /<h1\b[^>]*>The art of seeing things differently<\/h1>/);
assert.match(previewMarkup(journiaArticle), /\/demo-content\/articles\/gallery-interior\.webp/);
assert.match(previewMarkup(journiaArticle), /Demo article\./);
const nomaArticle = "/templates/noma/articles/demo-art-of-seeing-differently";
const nomaHome = previewMarkup("/templates/noma");
const nomaNewsletter = previewMarkup("/templates/noma/newsletter");
assert.match(nomaHome, /<h1\b[^>]*>Redefine curiosity<\/h1>/);
assert.match(nomaHome, /href="\/templates\/noma\/newsletter"/);
assert.match(nomaNewsletter, /<h1\b[^>]*>Articles<\/h1>/);
assert.match(nomaNewsletter, /data-grid-archive="true"/);
assert.ok(nomaNewsletter.includes(`href="${nomaArticle}"`));
assert.match(previewMarkup(nomaArticle), /<h1\b[^>]*>The art of seeing things differently<\/h1>/);
assert.match(previewMarkup(nomaArticle), /\/demo-content\/articles\/gallery-interior\.webp/);
const { redirects } = JSON.parse(readFileSync(join(build, "routes-manifest.json"), "utf8"));
assert.equal(redirects.find(({ source }) => source === "/templates/noma/articles")?.destination, "/templates/noma/newsletter");
assert.match(previewMarkup("/templates/noma/contact"), /Your Message/);
console.log(`Verified initial HTML for ${verified.size} template previews.`);
