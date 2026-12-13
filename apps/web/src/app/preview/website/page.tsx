import type { Metadata } from "next";
import { StandaloneDraftPreview } from "@/components/editor/standalone-draft-preview";
export const metadata: Metadata = {
  title: "Saved website preview",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <StandaloneDraftPreview />;
}
