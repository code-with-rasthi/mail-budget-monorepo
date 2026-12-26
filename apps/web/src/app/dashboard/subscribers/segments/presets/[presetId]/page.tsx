import { notFound } from "next/navigation";
import { PresetSegmentScreen } from "@/components/dashboard/segments";
import { readySegments } from "@/components/dashboard/segment-presets";

export const instant = false;
export const metadata = { title: "Ready-to-use segment" };

export default async function Page({ params }: { params: Promise<{ presetId: string }> }) {
  const { presetId } = await params;
  const preset = readySegments.find(({ id }) => id === presetId);
  if (!preset) notFound();
  return <PresetSegmentScreen preset={preset} />;
}
