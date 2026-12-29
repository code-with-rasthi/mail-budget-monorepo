import { AutomationScreen } from "@/components/dashboard/automation-editor";

export const instant = false;
export const metadata = { title: "Automation" };

export default async function Page({ params, searchParams }: {
  params: Promise<{ automationId: string }>;
  searchParams: Promise<{ view?: string | string[]; step?: string | string[] }>;
}) {
  const [{ automationId }, { view, step }] = await Promise.all([params, searchParams]);
  return <AutomationScreen id={automationId} view={view === "results" || view === "readers" ? view : "steps"}
    step={typeof step === "string" ? step : undefined} />;
}
