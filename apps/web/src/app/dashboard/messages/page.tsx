import { MessagesScreen } from "@/components/dashboard/messages";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Messages" };
export default function Page() {
  return <MessagesScreen />;
}
