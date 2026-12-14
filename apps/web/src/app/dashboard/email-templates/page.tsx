import { TemplatesScreen } from "@/components/dashboard/templates";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Email Templates" };
export default function Page() {
  return <TemplatesScreen kind="Newsletter" />;
}
