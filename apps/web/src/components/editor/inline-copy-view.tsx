"use client";

import type { CSSProperties } from "react";
import { EditableCopy } from "./editor-slots";
import { escapeContent, renderRichText } from "../../content/render";
import { useEmailAppearance } from "../../puck/newsletter/email-appearance-context";
import { useSiteAppearance } from "../../puck/website/environment";
import { useSiteAppearanceInspector } from "./site-appearance-context";
import { inlineColorVariable } from "../../puck/shared/inline-typography";
import styles from "./formatting-toolbar.module.css";

export type EditableCopyProps = {
  id: string;
  as: NonNullable<CopyProps["as"]>;
  markup: string;
  className: string;
  style?: CSSProperties;
};

type CopyProps = {
  id: string;
  editing: boolean;
  as?: "p" | "div" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  text?: unknown;
  html?: unknown;
  compact?: boolean;
  resolveHref?: (href: string) => string;
  className?: string;
  style?: CSSProperties;
};

export function InlineCopy({
  id,
  editing,
  as: Tag = "div",
  text,
  html,
  compact,
  resolveHref,
  className,
  style,
}: CopyProps) {
  const emailAppearance = useEmailAppearance();
  const siteInspector = useSiteAppearanceInspector();
  const siteAppearance = useSiteAppearance();
  const palette = emailAppearance ?? siteInspector ?? siteAppearance;
  const copyStyle: CSSProperties = {
    ...style,
    ...Object.fromEntries((palette?.colors ?? []).map(({ source, value }) => [inlineColorVariable(source), value])),
  };
  const markup =
    typeof html === "string"
      ? renderRichText(html, {
          inlineOnly: Tag !== "div",
          compactParagraphs: compact,
          resolveHref: editing ? undefined : resolveHref,
          palette,
          canvas: editing,
          blockId: id,
        })
      : escapeContent(text).replace(/\r\n?|\n/g, "<br>");
  const classes = [styles.copy, compact && styles.compact, className].filter(Boolean).join(" ");
  return editing ? (
    <EditableCopy id={id} as={Tag} markup={markup} className={classes} style={copyStyle} />
  ) : (
    <Tag className={classes} style={copyStyle} dangerouslySetInnerHTML={{ __html: markup }} />
  );
}
