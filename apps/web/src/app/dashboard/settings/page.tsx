import { Suspense } from "react";
import { SettingsScreen } from "@/components/dashboard/manage";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Settings" };
type Props = { searchParams: Promise<{ tab?: string | string[] }> };

async function SettingsEntry({ searchParams }: Props) {
  const { tab } = await searchParams;
  const initialTab = tab === "welcome-email" || tab === "subscriber-onboarding" ? tab : "general";
  return <SettingsScreen key={initialTab} initialTab={initialTab} />;
}

export default function Page({ searchParams }: Props) {
  return <Suspense fallback={<p>Loading settings…</p>}><SettingsEntry searchParams={searchParams} /></Suspense>;
}
