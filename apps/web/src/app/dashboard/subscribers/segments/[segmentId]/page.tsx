import { SegmentScreen } from "@/components/dashboard/segments";
export const instant = false;
export const metadata = { title: "Segment" };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ segmentId: string }>;
  searchParams: Promise<{ configure?: string; import?: string }>;
}) {
  const [{ segmentId }, query] = await Promise.all([params, searchParams]);
  return (
    <SegmentScreen
      id={segmentId}
      configure={query.configure === "1"}
      importing={query.import === "1"}
    />
  );
}
