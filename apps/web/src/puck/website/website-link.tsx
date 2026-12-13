"use client";
import type { ReactNode } from "react";
import { useWebsiteEnvironment } from "./environment";
import { resolvePageLink } from "./page-links";
export function WebsiteLink({
  href = "",
  pageId,
  newTab = false,
  children,
  className,
  editing = false,
  ariaLabel,
}: {
  href?: string;
  pageId?: string;
  newTab?: boolean;
  children: ReactNode;
  className?: string;
  editing?: boolean;
  ariaLabel?: string;
}) {
  const env = useWebsiteEnvironment();
  const resolved = resolvePageLink(href, pageId, env.pages);
  return (
    <a
      className={className}
      aria-label={ariaLabel}
      title={newTab ? "Opens in a new tab" : undefined}
      href={newTab ? env.newTabHref?.(resolved) || resolved : resolved}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noopener noreferrer" : undefined}
      onClick={(event) => {
        if (editing || env.editing) event.preventDefault();
        else if (newTab) env.beforeNewTab?.();
      }}
    >
      {children}
    </a>
  );
}
