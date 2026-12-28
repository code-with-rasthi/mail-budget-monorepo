"use client";
import { useState, type ReactNode } from "react";
import { ArticlePaywallPreview } from "@/content/article-paywall-preview";
import type { ArticlePaywall, PaywallVariant } from "@/puck/website/article-paywall";
import { useWebsiteEnvironment } from "@/puck/website/environment";
import { planPath } from "@/lib/reader-checkout";
import { currentPage, requestSignInLink } from "@/lib/reader-sign-in";

export type LivePaywallState = {
  variant: PaywallVariant;
  settings: ArticlePaywall;
  signedIn: boolean;
  /** False when no plan is on sale, so there is nothing to unlock with. */
  forSale: boolean;
};

/** The owner's paywall, working. `children` is the opening, all this page ever received. */
export function LivePaywall({ paywall, children }: { paywall: LivePaywallState; children: ReactNode }) {
  const { publicationSlug, onOpenSignInModal } = useWebsiteEnvironment();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const { variant, settings, signedIn, forSale } = paywall;

  async function subscribe(email: string) {
    setBusy(true);
    setMessage("");
    try {
      await requestSignInLink(publicationSlug!, { email, returnTo: currentPage(), subscribe: true });
      setMessage("Check your email. Open the link we sent you to keep reading.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ArticlePaywallPreview
      preview={{ variant, settings }}
      live={{
        opening: children,
        busy,
        message,
        onSubscribe: (email) => void subscribe(email),
        onUnlock: forSale ? () => window.location.assign(planPath(currentPage())) : undefined,
        onSignIn: signedIn ? undefined : onOpenSignInModal,
      }}
    />
  );
}
