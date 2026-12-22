import Image from "next/image";
import type { ReactNode } from "react";
import { BrandMark } from "./shell";
import s from "./auth.module.css";

export function OnboardingShell({ children }: { children: ReactNode }) {
  return (
    <div className={`${s.root} ${s.onboarding}`}>
      <div className={s.onboardingArt} aria-hidden="true">
        <Image
          src="/images/onboarding-img.png"
          alt=""
          fill
          loading="eager"
          sizes="(max-width: 640px) 100vw, 24vw"
        />
      </div>
      <main className={s.onboardingSide}>
        <div className={s.onboardingContent}>
          <span className={s.onboardingMark} role="img" aria-label="Mail Budget">
            <BrandMark />
          </span>
          {children}
        </div>
      </main>
    </div>
  );
}
