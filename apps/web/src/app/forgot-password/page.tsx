import { OnboardingShell } from "@/components/auth/onboarding-shell";
import { ForgotPasswordForm } from "@/components/auth/password-reset";

export const metadata = { title: "Forgot password · Publinn" };

export default function Page() {
  return (
    <OnboardingShell>
      <ForgotPasswordForm />
    </OnboardingShell>
  );
}
