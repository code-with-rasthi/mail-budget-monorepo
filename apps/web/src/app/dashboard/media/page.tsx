import { MediaScreen } from "@/components/dashboard/media";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Media" };
export default function Page() {
  return <MediaScreen />;
}
