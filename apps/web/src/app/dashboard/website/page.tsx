import { WebsiteScreen } from "@/components/dashboard/website";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Website" };
export default function Page() {
  return <WebsiteScreen />;
}
