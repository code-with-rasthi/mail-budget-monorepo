import type { Metadata } from "next";
import { OnboardingShell } from "@/components/auth/onboarding-shell";
import { ResetPasswordForm } from "@/components/auth/password-reset";

export const metadata: Metadata = {
  title: "Set a new password · Publinn",
  robots: { index: false },
  referrer: "no-referrer",
};

export default function Page() {
  return (
    <OnboardingShell>
      <ResetPasswordForm />
    </OnboardingShell>
  );
}
