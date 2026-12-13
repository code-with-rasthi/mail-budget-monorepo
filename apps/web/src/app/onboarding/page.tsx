import { Suspense } from "react";
import { AuthShell, Loading } from "@/components/auth/shell";
import { Onboarding } from "@/components/auth/onboarding";
export const metadata = { title: "Set up your publication · Mail Budget" };
export default function Page() {
  return (
    <AuthShell>
      <Suspense fallback={<Loading label="Loading…" />}>
        <Onboarding />
      </Suspense>
    </AuthShell>
  );
}
