import { SubscribersScreen } from "@/components/dashboard/subscribers";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Subscribers" };
export default function Page() {
  return <SubscribersScreen />;
}
