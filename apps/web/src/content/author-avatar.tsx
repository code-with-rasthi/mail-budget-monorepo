"use client";
/* eslint-disable @next/next/no-img-element */
import { useState, type CSSProperties } from "react";
import type { AuthorProfile } from "./model";
import { authorImageUrl } from "./authors";
import styles from "./article-header.module.css";

export function AuthorAvatar({ profile, size = 32 }: { profile: AuthorProfile; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = authorImageUrl(profile.avatarUrl);
  const initials = profile.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return (
    <span
      className={styles.avatar}
      title={profile.displayName}
      aria-hidden="true"
      style={{ "--avatar-size": `${size}px` } as CSSProperties}
    >
      {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} /> : initials}
    </span>
  );
}
