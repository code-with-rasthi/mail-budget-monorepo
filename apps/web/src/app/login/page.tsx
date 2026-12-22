import { Suspense } from "react";
import { Loading } from "@/components/auth/shell";
import { LoginForm } from "@/components/auth/forms";
import { OnboardingShell } from "@/components/auth/onboarding-shell";

export const metadata = { title: "Log in · Mail Budget" };

export default function Page() {
  return (
    <OnboardingShell>
      <Suspense fallback={<Loading label="Loading…" />}>
        <LoginForm />
      </Suspense>
    </OnboardingShell>
  );
}
