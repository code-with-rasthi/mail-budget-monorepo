import type { Metadata } from "next";
import { CloudlineView } from "@/puck/website/templates/cloudline/view";

export const metadata: Metadata = {
  title: "Cloudline — Newsletter Archive Template Preview",
  description: "The default Cloudline newsletter archive with placeholder articles.",
  robots: { index: false, follow: false },
};
export default function CloudlineNewsletterPage() {
  return <CloudlineView page="newsletter" />;
}
