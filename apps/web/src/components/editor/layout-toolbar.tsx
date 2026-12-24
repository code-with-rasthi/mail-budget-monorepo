import type { Overrides } from "@puckeditor/core";
import type { ReactNode } from "react";
import styles from "./formatting-toolbar.module.css";

const layoutBlocks = new Set(["Section", "Container", "EmailSection", "EmailContainer", "BodyContainer"]);

export function LayoutToolbarTheme({ componentType, children }: {
  componentType: string;
  children: ReactNode;
}) {
  return <>
    {children}
    {layoutBlocks.has(componentType) && <span hidden className={styles.lightLayoutToolbar} />}
  </>;
}

export const layoutToolbarOverrides = { componentOverlay: LayoutToolbarTheme } satisfies Partial<Overrides>;
