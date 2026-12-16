import { Suspense } from "react";
import { redirect } from "next/navigation";
import { isEditorId, publicationPostsHref } from "@/lib/editor-routes";
import { ContentEditor } from "@/content/editor";
export const metadata = {
  title: "Write articles · Budgetly",
  robots: { index: false, follow: false },
};
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function ContentEntry({ searchParams }: Props) {
  const params = await searchParams;
  const publication = typeof params.publication === "string" ? params.publication : null;
  const post = typeof params.post === "string" ? params.post : null;
  const template = typeof params.template === "string" ? params.template : null;
  const hasPostOrTemplate = isEditorId(publication) && (isEditorId(post) || isEditorId(template));
  if (!hasPostOrTemplate && params.local !== "1") {
    redirect(publicationPostsHref(isEditorId(publication) ? publication : undefined));
  }
  return <ContentEditor />;
}

export default function ContentPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<p>Loading content editor…</p>}>
      <ContentEntry searchParams={searchParams} />
    </Suspense>
  );
}
