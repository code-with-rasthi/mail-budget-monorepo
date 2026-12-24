import type { Metadata } from "next";
import { ContactEmailLink } from "@/components/auth/contact-email-link";
import { OnboardingShell } from "@/components/auth/onboarding-shell";

export const metadata: Metadata = {
  title: "Stop website messages · Publinn",
  robots: { index: false },
  referrer: "no-referrer",
};

export default function Page() {
  return (
    <OnboardingShell>
      <ContactEmailLink action="stop" />
    </OnboardingShell>
  );
}
