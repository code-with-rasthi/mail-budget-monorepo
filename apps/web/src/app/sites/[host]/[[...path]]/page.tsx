import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { cloudlineArticle } from "@/puck/website/templates/cloudline/article";
import type { WebsiteRoot } from "@/puck/website/model";
import { livePaywall } from "@/sites/live-paywall-copy";
import { MY_ACCOUNT_PATH, accountPageFromHeader } from "@/components/editor/my-account-model";
import { currentReader, readerPost } from "@/sites/reader-session";
import { getPlansForSale, getPost, getSite, type PublicSite } from "@/sites/site-api";
import { SiteView } from "@/sites/site-view";
import { siteForPage } from "@/sites/site-for-page";
import { pageMetadataText, pageSeo } from "@/puck/website/page-seo";

// Public sites: proxy.ts rewrites <host>/<path> here. Each request waits for
// the site's (briefly cached) published data, so missing pages answer 404.
export const instant = false;

type Props = { params: Promise<{ host: string; path?: string[] }> };

/** What a path on a site shows: one of its pages, or a post under /articles/<slug>. */
type Target =
  | { kind: "account" }
  | { kind: "page"; page: PublicSite["website"]["pages"][number] } | { kind: "post"; slug: string };

function target(site: PublicSite, path: string): Target | null {
  // Ours on every website, like /subscribe/plan: a writer's own page at this address isn't shown.
  if (path === MY_ACCOUNT_PATH) return { kind: "account" };
  const page = site.website.pages.find((p) => p.path === path && p.type !== "POST");
  if (page) return { kind: "page", page };
  const post = /^\/articles\/([^/]+)$/.exec(path);
  return post ? { kind: "post", slug: decodeURIComponent(post[1]) } : null;
}

async function load({ params }: Props) {
  const { host: rawHost, path = [] } = await params;
  const host = decodeURIComponent(rawHost);
  const pagePath = "/" + path.join("/");
  const result = await getSite(host);
  return { host, pagePath, result };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { host, pagePath, result } = await load(props);
  if (!result.ok) return { title: result.name ?? "Site not found", robots: { index: false } };
  const { site } = result;
  const name = site.publication.name;
  const to = target(site, pagePath);
  const canonical = `https://${site.redirectTo ?? host}${pagePath === "/" ? "" : pagePath}`;
  if (to?.kind === "account") return { title: `My account · ${name}`, robots: { index: false } };
  if (to?.kind === "post") {
    const post = await getPost(host, to.slug);
    if (!post) return { title: name };
    const description = post.seoDescription || post.excerpt || undefined;
    return {
      title: `${post.seoTitle || post.title} · ${name}`,
      description,
      alternates: { canonical },
      openGraph: {
        type: "article",
        title: post.seoTitle || post.title,
        description,
        siteName: name,
        url: canonical,
        ...(post.coverUrl ? { images: [post.coverUrl] } : {}),
      },
    };
  }
  const page = to?.page;
  const { title, description } = pageMetadataText({
    pageName: page?.title ?? name, path: page?.path ?? "/",
    seoTitle: page?.seoTitle, seoDescription: page?.seoDescription,
    publicationName: name, publicationDescription: site.publication.description,
  });
  const sharing = page ? pageSeo(page.data) : undefined;
  return {
    title,
    description,
    alternates: { canonical },
    ...(sharing?.allowIndexing === false ? { robots: { index: false, follow: true } } : {}),
    openGraph: {
      type: "website", title, description, siteName: name, url: canonical,
      ...(sharing?.sharingImageUrl ? { images: [sharing.sharingImageUrl] } : {}),
    },
  };
}

export default async function SitePage(props: Props) {
  const { host, pagePath, result } = await load(props);
  if (!result.ok) {
    if (result.code === "site_not_published") return <ComingSoon name={result.name} />;
    notFound();
  }
  const { site } = result;
  if (site.redirectTo) permanentRedirect(`https://${site.redirectTo}${pagePath}`);

  const to = target(site, pagePath);
  if (!to) notFound();
  const { slug } = site.publication;
  const reader = await currentReader(slug);
  if (to.kind === "account") {
    const data = accountPageFromHeader(site.website.parts.header ?? { root: { props: {} }, content: [] });
    return <SiteView site={siteForPage(site, data, pagePath)} data={data} pagePath={pagePath} reader={reader} />;
  }
  if (to.kind === "page") {
    const { data } = to.page;
    return <SiteView site={siteForPage(site, data, pagePath)} data={data} pagePath={pagePath} reader={reader} />;
  }

  const opening = await getPost(host, to.slug);
  if (!opening) notFound();
  const forReader = opening.locked ? await readerPost(slug, to.slug) : null;
  const post = forReader ?? opening;
  const layout = site.website.parts.articleLayout ?? cloudlineArticle;
  let paywall;
  if (post.locked) {
    const variant = post.audience === "PAID" ? "paid" : "signIn";
    // Without the plans the paywall still works; it only doesn't mention a price.
    const plans = variant === "paid" ? await getPlansForSale(slug).catch(() => null) : null;
    paywall = {
      variant,
      settings: livePaywall((layout.root.props as Partial<WebsiteRoot> | undefined)?.paywall, variant, plans),
      signedIn: forReader !== null,
      forSale: plans?.length !== 0,
    } as const;
  }
  return <SiteView site={siteForPage(site, layout)} data={layout} pagePath={pagePath} article={post} paywall={paywall} reader={reader} />;
}

function ComingSoon({ name }: { name?: string }) {
  return (
    <main style={{ margin: "20vh auto", maxWidth: 520, padding: 24, textAlign: "center" }}>
      <h1 style={{ fontSize: 28, fontWeight: 600 }}>{name ?? "Coming soon"}</h1>
      <p style={{ marginTop: 12, color: "#555" }}>This site hasn&apos;t been published yet.</p>
    </main>
  );
}
