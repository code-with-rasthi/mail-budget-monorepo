import { NewAutomationScreen } from "@/components/dashboard/automation-start";

export const instant = false;
export const metadata = { title: "New automation" };

export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams;
  return <NewAutomationScreen scratch={from === "scratch"} />;
}
