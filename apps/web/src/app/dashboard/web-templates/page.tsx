import { WebTemplatesScreen } from "@/components/dashboard/templates";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Web Templates" };
export default function Page() {
  return <WebTemplatesScreen />;
}
