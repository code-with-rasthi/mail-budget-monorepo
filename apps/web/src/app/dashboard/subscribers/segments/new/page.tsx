import { NewSegmentScreen } from "@/components/dashboard/segments";

export const instant = false;
export const metadata = { title: "New Segment" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ start?: string | string[] }>;
}) {
  const { start } = await searchParams;
  return <NewSegmentScreen start={start} />;
}
