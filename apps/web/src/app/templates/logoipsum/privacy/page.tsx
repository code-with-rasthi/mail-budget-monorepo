import type { Metadata } from "next";
import { LogoipsumView } from "@/puck/website/templates/logoipsum/view";

export const metadata: Metadata = {
  title: "Logoipsum — Privacy Policy Template Preview",
  robots: { index: false, follow: false },
};

export default function LogoipsumPrivacyPolicyPage() {
  return <LogoipsumView page="privacy" />;
}
