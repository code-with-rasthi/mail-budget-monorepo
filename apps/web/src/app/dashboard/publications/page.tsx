import { PublicationsScreen } from "@/components/dashboard/publications";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Publications" };
export default function Page() {
  return <PublicationsScreen />;
}
