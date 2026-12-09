import type { Metadata } from "next";
import { CloudlineView } from "@/puck/website/templates/cloudline/view";
export const metadata: Metadata = {
  title: "Cloudline — Template Preview",
  description: "Your Publication website template demonstration.",
  robots: { index: false, follow: false },
};
export default function CloudlinePage() {
  return <CloudlineView />;
}
