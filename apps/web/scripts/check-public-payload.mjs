import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { before, after, test } from "node:test";

const otherPageText = "Other page copy must stay on its own page";
const accountText = "Account copy must stay on the account page";
const postTitle = "Example post from this publication";
const block = (type, id, props) => ({ type, props: { id, name: id, style: {}, ...props } });
const document = (...content) => ({ root: { props: {} }, content });
const heading = (id, text) => block("Heading", id, { text, level: "h1" });
const reference = (part) => block("SitePart", part, { part });
const posts = (source = "latest") => block("Posts", "post-list", { layout: "grid", query: { source, limit: 3 } });
const carousel = (source) => block("Carousel", "carousel", { source, query: { source: "latest", limit: 3 }, videos: [], settings: {}, content: [] });
const post = {
  id: "example-post", slug: "example", title: postTitle, excerpt: "Example excerpt",
  audience: "EVERYONE", authors: [], categories: [], publishedAt: "2026-01-01T00:00:00Z",
};

function publishedSite(host) {
  const section = (child) => block("Section", "section", { content: [child] });
  const header = document(...(host.startsWith("header.") ? [section(posts())] : []));
  header.root.props.myAccount = document(heading("account-title", accountText));
  if (host.startsWith("modal.")) header.root.props.signInModal = document(section(posts()));
  const footer = document(...(host.startsWith("footer.") ? [section(posts())] : []));
  const page = (id, path, data) => ({ id, path, data, title: id, type: "PAGE" });
  return {
    host,
    publication: { id: "example-publication", name: "Example publication", slug: "example" },
    website: {
      pages: [
        page("home", "/", document(reference("header"), heading("home-title", "Example home"))),
        page("another", "/another", document(heading("another-title", otherPageText))),
        page("nested", "/nested", document(section(section(posts())))),
        page("carousel", "/carousel", document(carousel("posts"))),
        page("videos", "/videos", document(carousel("videos"))),
        page("footer", "/with-footer", document(reference("footer"))),
      ],
      parts: { header, footer, articleLayout: document(posts("related")) },
    },
    posts: [post],
  };
}

const api = createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  response.setHeader("content-type", "application/json");
  if (url.pathname === "/v1/public/sites") response.end(JSON.stringify(publishedSite(url.searchParams.get("host"))));
  else if (url.pathname === "/v1/public/sites/posts/current")
    response.end(JSON.stringify({ ...post, id: "current", slug: "current", title: "Current article" }));
  else response.writeHead(404).end("{}");
});

let web;
let port;
before(async () => {
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "localhost", "--port", "0"], {
    env: { ...process.env, NODE_ENV: "production", API_INTERNAL_URL: `http://127.0.0.1:${api.address().port}` },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let startup = "";
  for await (const chunk of web.stdout.iterator({ destroyOnReturn: false })) {
    startup += chunk;
    const match = startup.match(/Local:\s+http:\/\/localhost:(\d+)/);
    if (match && startup.includes("Ready")) {
      port = Number(match[1]);
      return;
    }
  }
  assert.fail(`Next.js did not start. Run a production build first.\n${startup}`);
}, { timeout: 15_000 });

after(async () => {
  if (web?.exitCode === null && web?.signalCode === null) {
    const exit = once(web, "exit");
    web.kill();
    await exit;
  }
  api.close();
});

async function render(path, host = "plain.localhost") {
  const response = await new Promise((resolve, reject) => {
    get({ hostname: "localhost", port, path, headers: { host: `${host}:${port}` } }, resolve).on("error", reject);
  });
  let html = "";
  response.setEncoding("utf8");
  for await (const chunk of response) html += chunk;
  assert.equal(response.statusCode, 200, `${host}${path}`);
  const payload = html.match(/<script[^>]*>self\.__next_f\.push[\s\S]*?<\/script>/g)?.join("");
  assert.ok(payload, "Expected the streamed React payload in the HTML");
  return { html, payload };
}

test("public pages and subscribe screens omit other page documents", async () => {
  const home = await render("/");
  assert.ok(home.html.includes("Example home"));
  const another = await render("/another");
  assert.ok(another.html.includes(otherPageText));
  for (const { payload } of [home, await render("/subscribe/plan")]) {
    assert.ok(!payload.includes(otherPageText));
    assert.ok(!payload.includes(accountText));
  }
  assert.ok((await render("/my-account")).html.includes(accountText));
});

test("only pages with article lists serialize the publication's posts", async () => {
  for (const [host, path] of [
    ["plain.localhost", "/"], ["plain.localhost", "/videos"],
    ["plain.localhost", "/subscribe/plan"], ["footer.localhost", "/subscribe/plan"],
  ]) {
    assert.ok(!(await render(path, host)).payload.includes(postTitle), `${host}${path}`);
  }
  for (const [host, path] of [
    ["plain.localhost", "/nested"], ["plain.localhost", "/carousel"],
    ["plain.localhost", "/articles/current"], ["header.localhost", "/"],
    ["header.localhost", "/subscribe/plan"], ["footer.localhost", "/with-footer"],
    ["modal.localhost", "/"],
  ]) {
    assert.ok((await render(path, host)).payload.includes(postTitle), `${host}${path}`);
  }
});
