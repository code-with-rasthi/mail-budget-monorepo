import { TemplatesScreen } from "@/components/dashboard/templates";
export const metadata = { title: "Email Templates" };
export default function Page() {
  return <TemplatesScreen kind="Newsletter" />;
}
