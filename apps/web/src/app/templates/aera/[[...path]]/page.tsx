import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { sharedDemoArticles } from "@/puck/website/article-source";
import { aeraTemplate } from "@/puck/website/templates/aera/template";
import { AeraView } from "@/puck/website/templates/aera/view";

type Props = { params: Promise<{ path?: string[] }> };
const articles = sharedDemoArticles.filter((post) => post.status === "published");

export function generateStaticParams() {
  return [
    ...aeraTemplate.pages.map(({ path }) => ({ path: path.split("/").filter(Boolean) })),
    ...articles.map(({ slug }) => ({ path: ["articles", slug] })),
  ];
}

function matchPreview(path: string[] = []) {
  if (path.length === 2 && path[0] === "articles") {
    const article = articles.find(({ slug }) => slug === path[1]);
    if (!article) notFound();
    return { title: article.title, pageId: "article", article };
  }
  const page = aeraTemplate.pages.find((entry) => entry.path === `/${path.join("/")}`);
  if (!page) notFound();
  return { title: page.name, pageId: page.id };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const preview = matchPreview((await params).path);
  return {
    title: `${preview.title} · Aera Template Preview`,
    robots: { index: false, follow: false },
  };
}

async function Preview({ params }: Props) {
  const { pageId, article } = matchPreview((await params).path);
  return <AeraView pageId={pageId} article={article} />;
}

export default function AeraPreviewPage({ params }: Props) {
  return (
    <Suspense fallback={<p role="status">Loading Aera…</p>}>
      <Preview params={params} />
    </Suspense>
  );
}
