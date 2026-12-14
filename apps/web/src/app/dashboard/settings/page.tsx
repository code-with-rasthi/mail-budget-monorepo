import { SettingsScreen } from "@/components/dashboard/manage";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Settings" };
export default function Page() {
  return <SettingsScreen />;
}
