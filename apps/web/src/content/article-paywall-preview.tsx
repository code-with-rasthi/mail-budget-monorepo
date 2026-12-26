"use client";

import type { CSSProperties } from "react";
import { EditorIcon } from "../components/editor/editor-icon";
import type { PaywallPreview } from "../puck/website/article-paywall";
import { useSiteAppearance } from "../puck/website/environment";
import { resolveSiteColor } from "../puck/website/site-appearance";
import styles from "./article-paywall-preview.module.css";

/** The editor supplies sample copy. A reader preview must only receive the public excerpt. */
export function ArticlePaywallPreview({ preview }: { preview: PaywallPreview }) {
  const { settings, variant } = preview;
  const copy = settings[variant];
  const { design } = settings;
  const free = variant === "signIn";
  const appearance = useSiteAppearance();
  const color = (value: string) => resolveSiteColor(value, appearance);
  const button = (
    <button
      type="button"
      disabled
      style={{
        background: color(design.buttonBackground),
        color: color(design.buttonColor),
        fontSize: design.buttonSize,
        borderRadius: design.buttonRadius ?? (free ? 24 : 12),
      }}
    >
      {copy.action}
    </button>
  );
  return (
    <div className={styles.preview} data-paywall-preview={variant}>
      <div className={styles.excerpt}>
        <p>On the first morning of spring, the market opens before sunrise. By seven, the first baskets of herbs have arrived and the square smells of fresh bread.</p>
        <div
          className={styles.ending}
          style={design.fade ? {
            "--fade-height": design.fadeHeight + "px",
            "--blur": design.blur + "px",
            "--fade-color": color(design.background),
          } as CSSProperties : undefined}
          data-fade={design.fade || undefined}
        >
          <h2>A closer look at the square</h2>
          <p>At the far end of the square, a small stall has been here for three generations. The family keeps a record of each harvest in a notebook tucked under the counter.</p>
          <p>Every spring, they turn to the first page and compare the dates with the season ahead.</p>
        </div>
      </div>
      <section
        data-paywall-prompt
        aria-label={free ? "Sign-in required preview" : "Paid subscription required preview"}
        className={styles.prompt}
        style={{
          background: color(design.background),
          padding: `${design.padding}px min(${design.padding}px, 8cqi)`,
          gap: design.gap,
          color: color(design.descriptionColor),
          fontSize: design.descriptionSize,
          "--link-color": color(design.linkColor),
        } as CSSProperties}
      >
        {design.showLock && (
          <span className={styles.lock} style={{ color: color(design.lockColor) }}>
            <EditorIcon name="lock" size={19} />
          </span>
        )}
        <h2 style={{ color: color(design.headingColor), fontSize: design.headingSize }}>{copy.heading}</h2>
        <p>{copy.description}</p>
        {free ? (
          <div className={styles.email}>
            <input type="email" aria-label="Email address" placeholder={copy.emailPlaceholder} disabled />
            {button}
          </div>
        ) : button}
        {(copy.note || copy.signIn) && (
          <div className={styles.note}>
            {copy.note} {copy.signIn && <span>{copy.signIn}</span>}
          </div>
        )}
        {free && copy.dismiss && <span className={styles.dismiss}>{copy.dismiss}</span>}
      </section>
    </div>
  );
}
