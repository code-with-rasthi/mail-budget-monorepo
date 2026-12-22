import { AcceptTeamInvitation } from "@/components/auth/accept-team-invitation";
import { OnboardingShell } from "@/components/auth/onboarding-shell";

export const instant = false;
export const metadata = {
  title: "Publication invitation · Mail Budget",
  robots: { index: false },
  referrer: "no-referrer",
} as const;

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <OnboardingShell><AcceptTeamInvitation token={token} /></OnboardingShell>;
}
