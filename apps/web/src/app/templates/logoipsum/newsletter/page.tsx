import type { Metadata } from "next";
import { LogoipsumView } from "@/puck/website/templates/logoipsum/view";

export const metadata: Metadata = {
  title: "Logoipsum — Newsletter Archive Template Preview",
  robots: { index: false, follow: false },
};

export default function LogoipsumNewsletterArchivePage() {
  return <LogoipsumView page="newsletter" />;
}
