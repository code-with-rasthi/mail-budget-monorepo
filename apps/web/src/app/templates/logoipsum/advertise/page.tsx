import type { Metadata } from "next";
import { LogoipsumView } from "@/puck/website/templates/logoipsum/view";

export const metadata: Metadata = {
  title: "Logoipsum — Advertise Template Preview",
  robots: { index: false, follow: false },
};

export default function LogoipsumAdvertisePage() {
  return <LogoipsumView page="advertise" />;
}
