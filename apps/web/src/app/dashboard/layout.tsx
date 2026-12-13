import { Suspense, type ReactNode } from "react";
import { DashboardProvider } from "@/dashboard/store";
import { DashboardShell } from "@/components/dashboard/shell";
export const metadata = {
  title: { default: "Dashboard · Mail Budget", template: "%s · Mail Budget" },
  robots: { index: false, follow: false },
};
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p>Loading your publication workspace…</p>}>
      <DashboardProvider>
        <DashboardShell>{children}</DashboardShell>
      </DashboardProvider>
    </Suspense>
  );
}
