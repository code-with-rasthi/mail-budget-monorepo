import { notFound } from "next/navigation";
import { cloudlineSectionCatalog as sectionCatalog } from "@/puck/website/templates/cloudline/section-catalog";
import { SectionPresetPreview } from "@/puck/website/templates/cloudline/section-preview";

export const metadata = {
  title: "Cloudline section preview",
  robots: { index: false, follow: false },
};
export function generateStaticParams() {
  return sectionCatalog.map((item) => ({ preset: item.id }));
}
export default async function SectionPreviewPage({
  params,
}: {
  params: Promise<{ preset: string }>;
}) {
  const { preset } = await params;
  if (!sectionCatalog.some((item) => item.id === preset)) notFound();
  return <SectionPresetPreview presetId={preset} />;
}
