import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findLogoipsumDemoArticle, logoipsumDemoArticles } from "@/puck/website/templates/logoipsum/article-preview";
import { LogoipsumView } from "@/puck/website/templates/logoipsum/view";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return logoipsumDemoArticles.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const article = findLogoipsumDemoArticle((await params).slug);
  if (!article) notFound();
  return {
    title: `${article.title} · Logoipsum Template Preview`,
    description: article.excerpt,
    robots: { index: false, follow: false },
  };
}

async function ArticlePreview({ params }: Props) {
  const article = findLogoipsumDemoArticle((await params).slug);
  if (!article) notFound();
  return <LogoipsumView article={article} />;
}

export default function LogoipsumArticlePage({ params }: Props) {
  return (
    <Suspense fallback={<p role="status">Loading article...</p>}>
      <ArticlePreview params={params} />
    </Suspense>
  );
}
