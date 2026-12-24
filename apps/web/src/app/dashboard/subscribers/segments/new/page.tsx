import { NewSegmentScreen } from "@/components/dashboard/segments";

export const instant = false;
export const metadata = { title: "New Segment" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ start?: string | string[]; copy?: string | string[] }>;
}) {
  const { start, copy } = await searchParams;
  return <NewSegmentScreen start={start} copy={copy} />;
}
