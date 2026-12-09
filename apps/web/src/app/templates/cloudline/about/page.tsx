import type { Metadata } from "next";
import { CloudlineView } from "@/puck/website/templates/cloudline/view";

export const metadata: Metadata = {
  title: "Cloudline — About Template Preview",
  description: "The Cloudline About page with editable story and team placeholders.",
  robots: { index: false, follow: false },
};
export default function CloudlineAboutPage() {
  return <CloudlineView page="about" />;
}
