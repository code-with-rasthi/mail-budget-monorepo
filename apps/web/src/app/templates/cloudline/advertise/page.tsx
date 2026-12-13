import type { Metadata } from "next";
import { CloudlineView } from "@/puck/website/templates/cloudline/view";
export const metadata: Metadata = {
  title: "Cloudline — Advertise Template Preview",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <CloudlineView page="advertise" />;
}
