import { Suspense } from "react";
import type { Metadata } from "next";
import { UnsubscribeForm } from "./unsubscribe-form";
import styles from "./unsubscribe.module.css";

export const metadata: Metadata = {
  title: "Unsubscribe | Email Budget",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function UnsubscribePage() {
  return (
    <main className={styles.page}>
      <div className={styles.panel}>
        <p className={styles.brand}>Email Budget</p>
        <Suspense fallback={<h1>Unsubscribe</h1>}>
          <UnsubscribeForm />
        </Suspense>
      </div>
    </main>
  );
}
