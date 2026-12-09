import type { Metadata } from "next";
import { CloudlineView } from "@/puck/website/templates/cloudline/view";
export const metadata: Metadata = {
  title: "Cloudline — Services Template Preview",
  description: "Cloudline Services with editable cards, process steps and a demo inquiry form.",
  robots: { index: false, follow: false },
};
export default function CloudlineServicesPage() {
  return <CloudlineView page="services" />;
}
