import { useContext, type CSSProperties, type ReactNode } from "react";
import type { Config } from "@puckeditor/core";
import type { BlockStyle } from "@/components/editor/mock-data";
import type { EditorBlockOption } from "@/components/editor/editor-model";
import { paddingStyles } from "../shared/padding";
import { borderWidthCss } from "../shared/border";
import type { NewsletterProps, EmailDetails } from "./model";
import {
  DEFAULT_EMAIL_IMAGE,
  EMAIL_COLUMN_TYPES,
  emailStyle,
  emailCanvasColor,
  emailFooterGradient,
  normalizedEmailStyle,
  emailUrl,
  emailWeight,
  emailFont,
} from "./render";
import styles from "./newsletter-blocks.module.css";
import { EmailArticleCanvas, EmailFooterContext, EmailHeaderCopy, EmailHeaderMetadata } from "../../content/email-context";
import { contentUrl, labeledDivider, renderRichText } from "../../content/render";
import { newsletterRichTextField } from "../../content/newsletter-rich-text";
import { newsletterColumnWidths } from "../../content/columns";
import { COLUMN_SLOTS } from "../shared/columns";
import { EMAIL_FOOTER_BRAND, emailFooterContent, emailFooterInset, emailFooterLogoWidth } from "./footer";
import { socialIconPath, socialIconSize, socialLinks } from "./social-links";

export const NEWSLETTER_BLOCKS: EditorBlockOption[] = [
  {
    type: "EmailArticleBody",
    kind: "posts",
    name: "Email body",
    description: "The selected article's shared main content",
  },
  {
    type: "EmailHeader",
    kind: "text",
    name: "Email header",
    description: "Your publication name or a heading",
  },
  {
    type: "EmailText",
    kind: "text",
    name: "Text",
    description: "A paragraph, story, or note",
  },
  {
    type: "EmailImage",
    kind: "image",
    name: "Image",
    description: "An image from an absolute URL",
  },
  {
    type: "EmailButton",
    kind: "button",
    name: "Button",
    description: "A clear next step for readers",
  },
  {
    type: "EmailDivider",
    kind: "divider",
    name: "Divider",
    description: "A little separation between ideas",
  },
  {
    type: "EmailFooter",
    kind: "footer",
    name: "Email footer",
    description: "Publication details and unsubscribe link",
    slots: ["social"],
  },
  {
    type: "EmailSocialLinks",
    kind: "button",
    name: "Social Links",
    description: "Links to your social profiles",
  },
  {
    type: "EmailColumns",
    kind: "columns",
    name: "Columns",
    description: "Adjustable columns for email layout",
    slots: [...COLUMN_SLOTS],
  },
];

function textStyle(s: BlockStyle): CSSProperties {
  return {
    fontFamily: emailFont(s.font),
    fontSize: s.fontSize,
    fontWeight: emailWeight(s.weight),
    color: s.color,
    lineHeight: s.lineHeight,
    letterSpacing: s.letterSpacing,
    textAlign: s.align as CSSProperties["textAlign"],
  };
}
function surface(s: BlockStyle): CSSProperties {
  return {
    background: s.background,
    borderStyle: "solid",
    borderWidth: borderWidthCss(s),
    borderColor: s.borderColor,
    borderRadius: s.radius,
  };
}
function Frame({
  id,
  name,
  value,
  children,
  divider = false,
  inset,
  footer = false,
}: {
  id: string;
  name: string;
  value: BlockStyle;
  children: ReactNode;
  divider?: boolean;
  inset?: number;
  footer?: boolean;
}) {
  const s = normalizedEmailStyle(value);
  return (
    <div
      data-budgetly-block-id={id}
      aria-label={name}
      className={styles.block}
      style={{
        ...textStyle(s),
        ...(divider ? { background: s.background } : surface(s)),
        ...paddingStyles(s),
        marginInline: inset,
        backgroundImage: footer ? emailFooterGradient(s) : undefined,
      }}
    >
      {children}
    </div>
  );
}
/* eslint-disable @next/next/no-img-element */
function FooterContent({ id, text, label, url, logoWidth, editing, social, align, hideLogo }: {
  id: string;
  text: ReactNode;
  label: string;
  url: string;
  logoWidth: number;
  editing: boolean;
  social?: ReactNode;
  align: string;
  hideLogo?: boolean;
}) {
  const context = useContext(EmailFooterContext);
  const footer = emailFooterContent(context?.publication, context?.copy.get(id) ?? (typeof text === "string" ? text : ""));
  const logo = contentUrl(footer.logoUrl, { image: true, web: true });

  return (
    <>
      <div className={styles.footerTop} data-alignment={align}>
        {!hideLogo && (logo ? (
          <p className={styles.footerIdentity}>
            <img src={logo} alt={footer.name} width={logoWidth} className={styles.footerLogo} />
          </p>
        ) : footer.name ? <p className={styles.footerIdentity}>{footer.name}</p> : null)}
        {social && <div className={styles.footerSocial}>{social}</div>}
      </div>
      {footer.address && <p className={styles.footerAddress}>{footer.address}</p>}
      {(footer.copy || (!context && typeof text !== "string")) && <p className={styles.copy}>{text}</p>}
      <p className={styles.footerLink}>
        <a href={emailUrl(url, { unsubscribe: true }) ?? "#"}
          onClick={editing ? (event) => event.preventDefault() : undefined}
          style={{ color: "inherit", textDecoration: "underline" }}>
          {label.trim() || "Unsubscribe"}
        </a>
      </p>
      <p className={styles.footerBrand}>{EMAIL_FOOTER_BRAND}</p>
    </>
  );
}
/* eslint-enable @next/next/no-img-element */

const hiddenStyle = { type: "custom" as const, render: () => <></> };
const nameField = { type: "text" as const };
const textField = { type: "textarea" as const, contentEditable: true };

export const newsletterConfig: Config<NewsletterProps, EmailDetails> = {
  root: {
    defaultProps: {
      subject: "A fresh perspective for your week",
      preheader: "A few good ideas, delivered with care.",
    },
    fields: { subject: { type: "text" }, preheader: { type: "text" }, canvasColor: { type: "text" } },
    render: ({ children, canvasColor }) => (
      <div className={styles.page} style={{ backgroundColor: emailCanvasColor(canvasColor) }}>{children}</div>
    ),
  },
  components: {
    EmailArticleBody: {
      label: "Email body",
      fields: {
        name: nameField,
        style: hiddenStyle,
        showTitle: hiddenStyle,
        showMeta: hiddenStyle,
      },
      defaultProps: {
        name: "Email body",
        showTitle: true,
        showMeta: true,
        style: emailStyle({ padding: 24 }),
      },
      render: ({ id, name, style, showTitle, showMeta }) => (
        <Frame id={id} name={name} value={style}>
          <EmailArticleCanvas id={id} style={style} showTitle={showTitle} showMeta={showMeta} />
        </Frame>
      ),
    },
    EmailHeader: {
      label: "Email header",
      fields: { name: nameField, style: hiddenStyle, text: textField },
      defaultProps: {
        name: "Email header",
        text: "THE BUDGETLY LETTER",
        style: emailStyle({
          fontSize: 14,
          weight: "Bold",
          letterSpacing: 2,
          color: "#D76A4B",
          padding: 28,
        }),
      },
      render: ({ id, name, text, style }) => (
        <Frame id={id} name={name} value={style}>
          <EmailHeaderMetadata id={id} style={style}>
            <EmailHeaderCopy id={id} style={style}>{text as ReactNode}</EmailHeaderCopy>
          </EmailHeaderMetadata>
        </Frame>
      ),
    },
    EmailText: {
      label: "Text",
      fields: {
        name: nameField,
        style: hiddenStyle,
        text: textField,
        inlineContent: {
          type: "object",
          objectFields: { html: newsletterRichTextField },
        },
      },
      defaultProps: {
        name: "Text",
        text: "Share something your readers will look forward to.",
        style: emailStyle({ padding: 20 }),
      },
      render: ({ id, name, text, style, inlineContent }) => (
        <Frame id={id} name={name} value={style}>
          {inlineContent ? (
            typeof inlineContent.html === "string" ? (
              <div className={styles.inlineCopy} dangerouslySetInnerHTML={{
                __html: renderRichText(inlineContent.html, { compactParagraphs: true }),
              }} />
            ) : <div className={styles.inlineCopy}>{inlineContent.html}</div>
          ) : <p className={styles.copy}>{text as ReactNode}</p>}
        </Frame>
      ),
    },
    EmailImage: {
      label: "Image",
      fields: { name: nameField, style: hiddenStyle, src: { type: "text" } },
      defaultProps: {
        name: "Image",
        src: DEFAULT_EMAIL_IMAGE,
        style: emailStyle({ padding: 24, alt: "Your newsletter image" }),
      },
      render: ({ id, name, src, style }) => {
        const s = normalizedEmailStyle(style);
        const url = contentUrl(src, { image: true, web: true });
        return (
          <Frame id={id} name={name} value={s}>
            {url ? (
              <>
                {/* Images are user-authored URLs, not build-time assets. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={s.alt}
                  className={styles.image}
                  style={{
                    maxWidth: s.widthMode === "Fixed" ? s.width : "100%",
                    margin:
                      s.align === "center" ? "0 auto" : s.align === "right" ? "0 0 0 auto" : "0",
                    borderRadius: s.radius,
                  }}
                />
              </>
            ) : (
              <div className={styles.missingImage}>Choose an image URL</div>
            )}
          </Frame>
        );
      },
    },
    EmailButton: {
      label: "Button",
      fields: { name: nameField, style: hiddenStyle },
      defaultProps: {
        name: "Button",
        style: emailStyle({
          widthMode: "Hug",
          padding: 14,
          background: "#E8734F",
          color: "#FFFFFF",
          weight: "Bold",
          fontSize: 14,
          radius: 5,
        }),
      },
      render: ({ id, name, style, puck }) => {
        const s = normalizedEmailStyle(style);
        return (
          <div
            data-budgetly-block-id={id}
            aria-label={name}
            style={{
              padding: "16px 24px",
              textAlign: s.align as CSSProperties["textAlign"],
            }}
          >
            <a
              href={emailUrl(s.url) ?? "#"}
              onClick={puck.isEditing ? (event) => event.preventDefault() : undefined}
              className={styles.button}
              style={{
                ...textStyle(s),
                ...surface(s),
                ...paddingStyles(s),
                width:
                  s.widthMode === "Fill" ? "100%" : s.widthMode === "Fixed" ? s.width : undefined,
                maxWidth: "100%",
              }}
            >
              {s.label}
            </a>
          </div>
        );
      },
    },
    EmailDivider: {
      label: "Divider",
      fields: { name: nameField, style: hiddenStyle, label: { type: "text", label: "Label" } },
      defaultProps: {
        name: "Divider",
        style: emailStyle({ padding: 24, borderWidth: 1 }),
      },
      render: ({ id, name, style, label }) => {
        const s = normalizedEmailStyle(style);
        const divider = labeledDivider(label, s.borderColor, Math.max(1, s.borderWidth));
        return (
          <Frame id={id} name={name} value={s} divider>
            {divider ? <div dangerouslySetInnerHTML={{ __html: divider }} /> : <hr
              style={{
                margin: 0,
                border: 0,
                borderTop: `${Math.max(1, s.borderWidth)}px solid ${s.borderColor}`,
              }}
            />}
          </Frame>
        );
      },
    },
    EmailFooter: {
      label: "Email footer",
      fields: {
        name: nameField,
        style: hiddenStyle,
        text: textField,
        unsubscribeLabel: { type: "text" },
        unsubscribeUrl: { type: "text" },
        social: { type: "slot", label: "Social Links", allow: ["EmailSocialLinks"] },
      },
      defaultProps: {
        name: "Email footer",
        text: "The Budgetly Letter\nYour publication address",
        unsubscribeLabel: "Unsubscribe",
        unsubscribeUrl: "{{unsubscribe_url}}",
        social: [],
        style: emailStyle({
          fontSize: 12,
          align: "center",
          color: "#8A91A0",
          background: "#F7F8FA",
          padding: 28,
        }),
      },
      render: ({ id, name, text, unsubscribeLabel, unsubscribeUrl, style, puck, social: Social }) => (
        <Frame id={id} name={name} value={style} inset={emailFooterInset(style.footerInset)} footer>
          <FooterContent id={id} text={text as ReactNode} label={unsubscribeLabel} url={unsubscribeUrl}
            logoWidth={emailFooterLogoWidth(style.footerLogoWidth)} editing={puck.isEditing} align={style.align} hideLogo={style.footerLogoHidden}
            social={Social && <Social minEmptyHeight={0} />} />
        </Frame>
      ),
    },
    EmailSocialLinks: {
      label: "Social Links",
      fields: {
        name: nameField, style: hiddenStyle, profiles: hiddenStyle,
        display: hiddenStyle, iconTone: hiddenStyle, iconSize: hiddenStyle,
      },
      defaultProps: {
        name: "Social Links",
        profiles: {},
        display: "Icons only",
        iconTone: "Dark",
        iconSize: 16,
        style: emailStyle({ align: "center", fontSize: 13, padding: 0, gap: 8 }),
      },
      render: ({ id, name, style, profiles, display, iconTone, iconSize, puck }) => {
        const s = normalizedEmailStyle(style);
        const size = socialIconSize(iconSize);
        return (
          <div className={styles.socialLinks} data-budgetly-block-id={id} aria-label={name}
            style={{ ...textStyle(s), ...paddingStyles(s), columnGap: s.gap, justifyContent: { left: "flex-start", center: "center", right: "flex-end" }[s.align] }}>
            {socialLinks(profiles, puck.isEditing).map(({ id, label, href }) => {
              const contents = (
                <>
                  {display !== "Text only" &&
                    // A raster asset keeps these icons available in email clients too.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={socialIconPath(id, iconTone)} alt="" width={size} height={size} />}
                  {display !== "Icons only" && label}
                </>
              );
              const linkStyle = { border: `${s.borderWidth}px solid ${s.borderColor}`, borderRadius: s.radius };
              return href ? (
                <a key={id} href={href} aria-label={label} style={linkStyle}
                  onClick={puck.isEditing ? (event) => event.preventDefault() : undefined}>{contents}</a>
              ) : <span key={id} aria-label={label} style={linkStyle}>{contents}</span>;
            })}
          </div>
        );
      },
    },
    EmailColumns: {
      label: "Columns",
      fields: {
        name: nameField,
        style: hiddenStyle,
        leftWidth: hiddenStyle,
        columnLayout: hiddenStyle,
        stackOnMobile: hiddenStyle,
        left: { type: "slot", allow: EMAIL_COLUMN_TYPES },
        right: { type: "slot", allow: EMAIL_COLUMN_TYPES },
        third: { type: "slot", allow: EMAIL_COLUMN_TYPES },
        fourth: { type: "slot", allow: EMAIL_COLUMN_TYPES },
      },
      defaultProps: {
        name: "Columns",
        style: emailStyle({ padding: 20, gap: 20 }),
        left: [],
        right: [],
        third: [],
        fourth: [],
        leftWidth: 50,
        stackOnMobile: true,
      },
      render: ({ id, name, style, left, right, third, fourth, columnLayout, leftWidth, stackOnMobile }) => {
        const s = normalizedEmailStyle(style);
        const widths = newsletterColumnWidths({ columnLayout, leftWidth });
        return (
          <Frame id={id} name={name} value={s}>
            <table role="presentation" className={styles.columns} data-stack={stackOnMobile !== false}>
              <tbody>
                <tr>
                  {[left, right, third, fourth].slice(0, widths.length).map((Column, index) => (
                    <td key={COLUMN_SLOTS[index]} className={styles.column} style={{
                      width: `${widths[index]}%`,
                      paddingLeft: index ? s.gap / 2 : 0,
                      paddingRight: index < widths.length - 1 ? s.gap / 2 : 0,
                      verticalAlign: s.verticalAlign,
                    }}>
                      {Column && <Column minEmptyHeight={100} />}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </Frame>
        );
      },
    },
  },
};
