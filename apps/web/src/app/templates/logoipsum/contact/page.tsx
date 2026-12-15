import type { Metadata } from "next";
import { LogoipsumView } from "@/puck/website/templates/logoipsum/view";

export const metadata: Metadata = {
  title: "Logoipsum — Contact Template Preview",
  robots: { index: false, follow: false },
};

export default function LogoipsumContactPage() {
  return <LogoipsumView page="contact" />;
}
