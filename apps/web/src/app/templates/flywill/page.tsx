import type { Metadata } from "next";
import { FlywillView } from "@/puck/website/templates/flywill/view";
export const metadata: Metadata = {
  title: "Flywill AI — Template Preview",
  description: "Flywill AI website template demonstration.",
};
export default function FlywillPage() {
  return <FlywillView />;
}
