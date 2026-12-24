"use client";
/* eslint-disable @next/next/no-img-element */
import { useContext } from "react";
import { EmailFooterContext } from "./email-context";
import type { BlockStyle } from "../components/editor/mock-data";
import { paddingStyles } from "../puck/shared/padding";
import { borderWidthCss } from "../puck/shared/border";
import { useEmailAppearance } from "../puck/newsletter/email-appearance-context";
import { readEmailMasthead, MASTHEAD_HEIGHT, type EmailMasthead } from "../puck/newsletter/masthead";
import { mastheadAssets } from "../puck/newsletter/masthead-render";
import { EMAIL_FOOTER_BRAND } from "../puck/newsletter/footer";
import type { EmailHeaderImage } from "../puck/newsletter/model";
import styles from "../puck/newsletter/newsletter-blocks.module.css";

export function EmailMastheadCanvas({ value, image, style, box }: {
  value: EmailMasthead; image: EmailHeaderImage; style: BlockStyle; box?: BlockStyle;
}) {
  const appearance = useEmailAppearance();
  const publication = useContext(EmailFooterContext)?.publication;
  const settings = readEmailMasthead(value, appearance ?? { colors: [] });
  if (!settings) return null;
  const assets = mastheadAssets(settings, image, publication, { web: true, allowLocal: true });
  const margin = style.align === "left" ? "0 auto 0 0" : style.align === "right" ? "0 0 0 auto" : "0 auto";
  const surface = box ? {
    ...paddingStyles(box), borderStyle: "solid", borderColor: box.borderColor,
    borderWidth: borderWidthCss(box), borderRadius: box.radius,
  } : { borderRadius: style.radius };
  return (
    <div className={styles.masthead} style={{ maxWidth: style.widthMode === "Fixed" ? style.width : "100%", margin }}>
      {assets.plainPhoto && assets.photo ? (
        <img className={styles.image} src={assets.photo} alt={image.alt} style={surface} />
      ) : (
        <div className={styles.mastheadBanner} role={!assets.logo && settings.logoSource === "none" && image.alt && assets.usesPhoto ? "img" : undefined}
          aria-label={!assets.logo && settings.logoSource === "none" && assets.usesPhoto ? image.alt || undefined : undefined}
          style={{ minHeight: MASTHEAD_HEIGHT, backgroundColor: settings.backgroundColor, backgroundImage: assets.backgroundImage,
            ...surface, textAlign: settings.logoAlign, justifyItems: settings.logoAlign,
            color: assets.ink, fontSize: Math.min(settings.logoSize, 36) }}>
          {assets.logo ? <img src={assets.logo} alt={assets.logoName} height={settings.logoSize} style={{ height: settings.logoSize }} /> :
            settings.logoSource === "publication" ? assets.logoName : undefined}
        </div>
      )}
      {settings.showLine && <p className={styles.mastheadCredit}>
        {settings.words}{" "}{assets.lineLogo ? <img src={assets.lineLogo} alt={settings.lineLogoAlt} height={18} /> : <strong>{EMAIL_FOOTER_BRAND}</strong>}
      </p>}
    </div>
  );
}
