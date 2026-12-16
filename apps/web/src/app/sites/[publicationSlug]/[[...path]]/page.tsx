import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { PublicSite } from "@/components/public-site/public-site";
import type { PublishedPage } from "@/components/public-site/public-site-model";

type Props = { params: Promise<{ publicationSlug: string; path?: string[] }> };

const readPublishedPage = cache(async (slug: string, path: string) => {
  const origin = (process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000")
    .replace(/\/$/, "");
  const target = new URL(origin + "/v1/public/sites/" + encodeURIComponent(slug));
  target.searchParams.set("path", path);
  const response = await fetch(target, { cache: "no-store" });
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error("The published website could not be loaded.");
  return response.json() as Promise<PublishedPage>;
});

async function publicationPage(params: Props["params"]) {
  const { publicationSlug, path: segments } = await params;
  const path = "/" + (segments?.join("/") ?? "");
  return { site: await readPublishedPage(publicationSlug, path), path };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { site, path } = await publicationPage(params);
  const { content, publication } = site;
  if (content.kind === "article") {
    return {
      title: content.seoTitle || content.article.title,
      description: content.seoDescription || content.article.excerpt || publication.description,
    };
  }
  return {
    title: content.page.seoTitle || (path === "/" ? publication.name : content.page.title),
    description: content.page.seoDescription || publication.description,
  };
}

async function PublishedContent({ params }: Props) {
  const { site, path } = await publicationPage(params);
  return <PublicSite site={site} path={path} />;
}

export default function Page({ params }: Props) {
  return (
    <Suspense fallback={<p role="status">Loading publication…</p>}>
      <PublishedContent params={params} />
    </Suspense>
  );
}
