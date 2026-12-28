"use client";

import type { CSSProperties, ReactNode } from "react";
import { EditorIcon } from "../components/editor/editor-icon";
import type { PaywallPreview } from "../puck/website/article-paywall";
import { useSiteAppearance } from "../puck/website/environment";
import { resolveSiteColor } from "../puck/website/site-appearance";
import styles from "./article-paywall-preview.module.css";

/** What makes the paywall work on a published website. `opening` is only ever the public part. */
export type PaywallActions = {
  opening: ReactNode;
  busy: boolean;
  message: string;
  onSubscribe: (email: string) => void;
  onUnlock?: () => void;
  onSignIn?: () => void;
};

/** The owner's paywall: a picture with sample text in the editor, the real one with `live`. */
export function ArticlePaywallPreview({ preview, live }: { preview: PaywallPreview; live?: PaywallActions }) {
  const { settings, variant } = preview;
  const copy = settings[variant];
  const { design } = settings;
  const free = variant === "signIn";
  const appearance = useSiteAppearance();
  const color = (value: string) => resolveSiteColor(value, appearance);
  const button = (
    <button
      type={free && live ? "submit" : "button"}
      disabled={!live || live.busy}
      aria-busy={live?.busy || undefined}
      onClick={free ? undefined : live?.onUnlock}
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
  const fade = design.fade ? {
    "--fade-height": design.fadeHeight + "px",
    "--blur": design.blur + "px",
    "--fade-color": color(design.background),
  } as CSSProperties : undefined;
  const emailRow = <>
    <input type="email" name="email" aria-label="Email address" placeholder={copy.emailPlaceholder}
      disabled={!live} readOnly={live?.busy} required maxLength={254} autoComplete="email" />
    {button}
  </>;
  const signIn = !live
    ? copy.signIn && <span>{copy.signIn}</span>
    : live.onSignIn && copy.signIn && (
      <button type="button" className={styles.link} onClick={live.onSignIn}>{copy.signIn}</button>
    );
  // Without its link, "Already subscribed?" asks nothing.
  const note = live && free && !signIn ? "" : copy.note;
  return (
    <div className={styles.preview} data-paywall-preview={variant}>
      {live ? <div className={styles.opening} style={fade} data-fade={design.fade || undefined}>{live.opening}</div> : <div className={styles.excerpt}>
        <p>On the first morning of spring, the market opens before sunrise. By seven, the first baskets of herbs have arrived and the square smells of fresh bread.</p>
        <div
          className={styles.ending}
          style={fade}
          data-fade={design.fade || undefined}
        >
          <h2>A closer look at the square</h2>
          <p>At the far end of the square, a small stall has been here for three generations. The family keeps a record of each harvest in a notebook tucked under the counter.</p>
          <p>Every spring, they turn to the first page and compare the dates with the season ahead.</p>
        </div>
      </div>}
      <section
        data-paywall-prompt
        aria-label={(free ? "Sign-in required" : "Paid subscription required") + (live ? "" : " preview")}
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
        {!free ? (!live || live.onUnlock ? button : <p>There is no paid plan to choose right now.</p>) : live ? (
          <form
            className={styles.email}
            onSubmit={(event) => {
              event.preventDefault();
              live.onSubscribe(String(new FormData(event.currentTarget).get("email")));
            }}
          >
            {emailRow}
          </form>
        ) : <div className={styles.email}>{emailRow}</div>}
        {live && <p role="status" className={styles.message}>{live.message}</p>}
        {(note || signIn) && (
          <div className={styles.note}>
            {note} {signIn}
          </div>
        )}
        {/* eslint-disable @next/next/no-html-link-for-pages -- this "/" is the website's home, not the app's */}
        {free && copy.dismiss && (live
          ? <a href="/" className={styles.dismiss}>{copy.dismiss}</a>
          : <span className={styles.dismiss}>{copy.dismiss}</span>)}
        {/* eslint-enable @next/next/no-html-link-for-pages */}
      </section>
    </div>
  );
}
