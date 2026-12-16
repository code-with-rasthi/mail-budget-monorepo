import { notFound } from "next/navigation";
import { cloudlinePreviewLibrary } from "@/content/fixtures";
import { findArticle, publishedArticles } from "@/content/library";
import { CloudlineView } from "@/puck/website/templates/cloudline/view";

export const metadata = {
  title: "Cloudline — Article Template Preview",
  robots: { index: false, follow: false },
};
export function generateStaticParams() {
  return publishedArticles(cloudlinePreviewLibrary).map((article) => ({ slug: article.slug }));
}
export default async function ArticleTemplatePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!findArticle(cloudlinePreviewLibrary, slug)) notFound();
  return <CloudlineView page="article" articleSlug={slug} />;
}
