import { Suspense } from "react";
import { LocalArticleView } from "@/content/local-article";
export const metadata = {
  title: "Local article preview · Budgetly",
  robots: { index: false, follow: false },
};
async function Article({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <LocalArticleView slug={slug} />;
}
export default function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<p>Loading article…</p>}>
      <Article params={params} />
    </Suspense>
  );
}
