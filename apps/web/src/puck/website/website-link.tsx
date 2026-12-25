"use client";
import type { ReactNode } from "react";
import { useWebsiteEnvironment } from "./environment";
import { SIGN_IN_MODAL_HREF } from "./modal-link";
import { resolvePageLink } from "./page-links";
import { isCurrentPageLink } from "./queries";
export function WebsiteLink({
  href = "",
  pageId,
  newTab = false,
  children,
  className,
  editing = false,
  ariaLabel,
  checkCurrent,
  onFollow,
}: {
  href?: string;
  pageId?: string;
  newTab?: boolean;
  children: ReactNode;
  className?: string;
  editing?: boolean;
  ariaLabel?: string;
  checkCurrent?: boolean;
  onFollow?: () => void;
}) {
  const env = useWebsiteEnvironment();
  const link = resolvePageLink(href, pageId, env.pages, env.published);
  const signIn = link === SIGN_IN_MODAL_HREF;
  const canOpen = !!env.onOpenSignInModal;
  const isEditing = editing || env.editing;
  const opensNewTab = newTab && !signIn;
  const resolved = signIn ? (canOpen || isEditing ? link : undefined) : env.resolveHref?.(link) ?? link;
  return (
    <a
      className={className}
      aria-label={ariaLabel}
      aria-current={checkCurrent && !signIn && isCurrentPageLink(link, env.pagePath ?? "/") ? "page" : undefined}
      aria-haspopup={signIn && canOpen ? "dialog" : undefined}
      aria-disabled={signIn && !canOpen && !isEditing ? true : undefined}
      title={opensNewTab ? "Opens in a new tab" : undefined}
      href={(href || pageId) && resolved ? (opensNewTab ? env.newTabHref?.(resolved) || resolved : resolved) : undefined}
      target={opensNewTab ? "_blank" : undefined}
      rel={opensNewTab ? "noopener noreferrer" : undefined}
      onClick={(event) => {
        if (isEditing || signIn) event.preventDefault();
        if (isEditing) return;
        if (signIn) {
          if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)
            env.onOpenSignInModal?.();
          return;
        }
        if (opensNewTab) env.beforeNewTab?.();
        onFollow?.();
      }}
    >
      {children}
    </a>
  );
}
