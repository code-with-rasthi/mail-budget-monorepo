import { Suspense, type ReactNode } from "react";
import { DashboardWorkspace } from "@/components/dashboard/workspace";
export const metadata = {
  title: { default: "Dashboard · Mail Budget", template: "%s · Mail Budget" },
  robots: { index: false, follow: false },
};
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p>Loading your publication workspace…</p>}>
      <DashboardWorkspace>{children}</DashboardWorkspace>
    </Suspense>
  );
}
