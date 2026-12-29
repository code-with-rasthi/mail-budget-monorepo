import { Suspense } from "react";
import { redirect } from "next/navigation";
import { isEditorId, publicationPostsHref } from "@/lib/editor-routes";
import { AutomationEmailEditor, ContentEditor, WelcomeEmailEditor } from "@/content/editor";
import { automationsAvailable } from "@/dashboard/automation-source";
export const metadata = {
  title: "Write articles · Publinn",
  robots: { index: false, follow: false },
};
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function ContentEntry({ searchParams }: Props) {
  const params = await searchParams;
  const publication = typeof params.publication === "string" ? params.publication : null;
  const post = typeof params.post === "string" ? params.post : null;
  const template = typeof params.template === "string" ? params.template : null;
  if (params.welcome === "1" && isEditorId(publication)) {
    const starter = typeof params.starter === "string" ? params.starter : undefined;
    return <WelcomeEmailEditor key={publication + ":" + (starter ?? "")} publicationId={publication} starter={starter} />;
  }
  const { automation, step } = params;
  if (automationsAvailable && isEditorId(publication) && typeof automation === "string" && typeof step === "string")
    return <AutomationEmailEditor key={automation + ":" + step} publicationId={publication} automationId={automation} stepId={step} />;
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
