import type { Metadata } from "next";
import { ContactEmailLink } from "@/components/auth/contact-email-link";
import { OnboardingShell } from "@/components/auth/onboarding-shell";

export const metadata: Metadata = {
  title: "Confirm your emails · Publinn",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Where the email after a form leads (AUTOMATIONS_FORM_CONFIRMATION_URL). Also open when the Automations screens are hidden. */
export default function Page() {
  return (
    <OnboardingShell>
      <ContactEmailLink action="emails" />
    </OnboardingShell>
  );
}
