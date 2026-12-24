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
  const link = resolvePageLink(href, pageId, env.pages, env.published);
  const resolved = env.resolveHref?.(link) ?? link;
  return (
    <a
      className={className}
      aria-label={ariaLabel}
      title={newTab ? "Opens in a new tab" : undefined}
      href={href || pageId ? (newTab ? env.newTabHref?.(resolved) || resolved : resolved) : undefined}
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
