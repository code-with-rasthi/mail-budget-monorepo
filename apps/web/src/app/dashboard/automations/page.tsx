import { AutomationsScreen } from "@/components/dashboard/automations";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Automations" };
export default function Page() {
  return <AutomationsScreen />;
}
