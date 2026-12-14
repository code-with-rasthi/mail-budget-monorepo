import { OverviewScreen } from "@/components/dashboard/overview";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Dashboard" };
export default function Page() {
  return <OverviewScreen />;
}
