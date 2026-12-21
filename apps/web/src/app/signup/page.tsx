import { Suspense } from "react";
import { SignupForm } from "@/components/auth/forms";
import { OnboardingShell } from "@/components/auth/onboarding-shell";
import { Loading } from "@/components/auth/shell";

export const metadata = { title: "Create your account · Mail Budget" };

export default function Page() {
  return (
    <OnboardingShell>
      <Suspense fallback={<Loading label="Loading…" />}>
        <SignupForm />
      </Suspense>
    </OnboardingShell>
  );
}
