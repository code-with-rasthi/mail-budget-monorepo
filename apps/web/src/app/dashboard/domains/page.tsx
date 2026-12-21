import { DomainsScreen } from "@/components/dashboard/domains";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Domains" };
export default function Page() {
  return <DomainsScreen />;
}
