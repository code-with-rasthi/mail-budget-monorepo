import { redirect } from "next/navigation";

/**
 * app.<domain> opens on sign-up. The sign-up page sends people who are already
 * signed in on to their dashboard (or onboarding), so this is the only entry point.
 */
export default function Home() {
  redirect("/signup");
}
