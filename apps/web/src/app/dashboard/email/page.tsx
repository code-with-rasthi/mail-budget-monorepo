import { EmailScreen } from "@/components/dashboard/email";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Email" };
export default function Page() {
  return <EmailScreen />;
}
