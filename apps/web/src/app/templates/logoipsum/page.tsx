import type { Metadata } from "next";
import { LogoipsumView } from "@/puck/website/templates/logoipsum/view";

export const metadata: Metadata = {
  title: "Logoipsum — Template Preview",
  description: "Logoipsum's shared header, architectural signup hero and burgundy footer.",
  robots: { index: false, follow: false },
};
export default function LogoipsumPage() {
  return <LogoipsumView />;
}
