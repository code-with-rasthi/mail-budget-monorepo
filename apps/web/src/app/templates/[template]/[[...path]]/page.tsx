import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { resolveTemplatePreview, templatePreviewParams } from "@/puck/website/templates/preview-routes";

type Props = { params: Promise<{ template: string; path?: string[] }> };

export async function generateStaticParams() {
  return templatePreviewParams();
}

const previewFor = cache(async (params: Props["params"]) => {
  const { template, path } = await params;
  const preview = await resolveTemplatePreview(template, path);
  if (!preview) notFound();
  return preview;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { title, name, description } = await previewFor(params);
  return {
    title: `${title} · ${name} Template Preview`,
    description,
    robots: { index: false, follow: false },
  };
}

async function Preview({ params }: Props) {
  return (await previewFor(params)).content;
}

export default function TemplatePreviewPage({ params }: Props) {
  return (
    <Suspense fallback={<p role="status">Loading template preview…</p>}>
      <Preview params={params} />
    </Suspense>
  );
}
