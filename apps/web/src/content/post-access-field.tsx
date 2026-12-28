"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import type { ArticleDocument } from "./model";
import { NO_PLAN_FOR_SALE, POST_ACCESS, postAccessHint, type PostAccess } from "./post-access";
import styles from "./post-access-field.module.css";

/** Free, sign-in required or paid. In the Send window and in Post settings. */
export function PostAccessField({ publicationId, article, disabled, label, onChange }: {
  publicationId: string;
  article: ArticleDocument;
  disabled?: boolean;
  /** Off where the section around it already has this title. */
  label?: boolean;
  onChange: (access: PostAccess) => void;
}) {
  const hint = useId();
  const [planForSale, setPlanForSale] = useState<boolean>();
  useEffect(() => {
    let active = true;
    // If this can't be read, Paid stays off and the reason isn't guessed.
    api<{ paidPlanForSale: boolean }>(`/publications/${encodeURIComponent(publicationId)}/posts/access`)
      .then((choices) => active && setPlanForSale(choices.paidPlanForSale))
      .catch(() => undefined);
    return () => { active = false; };
  }, [publicationId]);
  const access = article.webAccess ?? "EVERYONE";
  return (
    <div className={styles.field}>
      <label>
        {label && "Who can read it"}
        <select value={access} disabled={disabled} aria-label="Who can read it" aria-describedby={hint}
          onChange={(event) => onChange(event.target.value as PostAccess)}>
          {Object.entries(POST_ACCESS).map(([value, label]) =>
            <option key={value} value={value} disabled={value === "PAID" && !planForSale && access !== "PAID"}>{label}</option>)}
        </select>
      </label>
      <small id={hint}>
        {postAccessHint(access, { web: article.publishOnWeb !== false, email: article.sendEmail !== false })}
        {planForSale === false && <> {access === "PAID" ? "No paid plan is on sale, so new readers can’t unlock it." : NO_PLAN_FOR_SALE}{" "}
          <Link href="/dashboard/paid-plans">Paid Plans</Link></>}
      </small>
    </div>
  );
}
