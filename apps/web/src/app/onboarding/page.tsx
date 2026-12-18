import { Suspense } from "react";
import { OnboardingShell } from "@/components/auth/onboarding-shell";
import { Onboarding } from "@/components/auth/onboarding";
import { Loading } from "@/components/auth/shell";

export const metadata = { title: "Set up your publication · Mail Budget" };

export default function Page() {
  return (
    <OnboardingShell>
      <Suspense fallback={<Loading label="Loading…" />}>
        <Onboarding />
      </Suspense>
    </OnboardingShell>
  );
}
