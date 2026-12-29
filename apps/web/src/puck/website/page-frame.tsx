"use client";

import { useId, useMemo, type CSSProperties, type ReactNode } from "react";
import type { WebsiteRoot } from "./model";
import { pageSitePartAttributes } from "./page-site-parts";
import { scopedPageCss } from "./page-custom-css";
import { useSiteAppearance } from "./environment";
import { resolveSiteColor, siteFontStack } from "./site-appearance";
import styles from "./website-blocks.module.css";

export function WebsitePageFrame({
  children,
  contentWidth = 1120,
  gutter = 24,
  background = "#118DEE",
  partOnly,
  fullHeight,
  showHeader,
  showFooter,
  customCss,
}: Partial<WebsiteRoot> & { children: ReactNode }) {
  const scope = useId();
  const appearance = useSiteAppearance();
  const css = useMemo(() => scopedPageCss(customCss, scope), [customCss, scope]);
  const page = (
    <div
      className={styles.page}
      {...pageSitePartAttributes({ showHeader, showFooter })}
      data-page-css-scope={css ? scope : undefined}
      data-part-only={partOnly || undefined}
      data-full-height={fullHeight || undefined}
      style={
        {
          "--site-content-width": contentWidth + "px",
          "--site-gutter": gutter + "px",
          background: resolveSiteColor(background, appearance),
          ...(partOnly ? { minHeight: 0, paddingTop: 0 } : {}),
          ...(appearance?.bodyFont ? { fontFamily: siteFontStack(appearance.bodyFont) } : {}),
          ...(fullHeight ? { minHeight: "100svh", display: "grid", paddingTop: 0 } : {}),
        } as CSSProperties
      }
    >
      {children}
    </div>
  );
  if (!css) return page;
  return (
    <div className={partOnly ? undefined : styles.pageCssBoundary}>
      <style>{css}</style>
      {page}
    </div>
  );
}
