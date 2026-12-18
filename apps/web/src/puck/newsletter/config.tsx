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
  normalizedEmailStyle,
  emailUrl,
  emailWeight,
  emailFont,
} from "./render";
import styles from "./newsletter-blocks.module.css";
import { EmailArticleCanvas, EmailFooterContext, EmailHeaderCopy, EmailHeaderMetadata } from "../../content/email-context";
import { contentUrl } from "../../content/render";
import { EMAIL_FOOTER_BRAND, emailFooterContent, emailFooterLogoWidth } from "./footer";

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
  },
  {
    type: "EmailColumns",
    kind: "columns",
    name: "Two columns",
    description: "Two independently editable columns",
    slots: ["left", "right"],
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
}: {
  id: string;
  name: string;
  value: BlockStyle;
  children: ReactNode;
  divider?: boolean;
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
      }}
    >
      {children}
    </div>
  );
}
/* eslint-disable @next/next/no-img-element */
function FooterContent({ id, text, label, url, logoWidth, editing }: {
  id: string;
  text: ReactNode;
  label: string;
  url: string;
  logoWidth: number;
  editing: boolean;
}) {
  const context = useContext(EmailFooterContext);
  const footer = emailFooterContent(context?.publication, context?.copy.get(id) ?? (typeof text === "string" ? text : ""));
  const logo = contentUrl(footer.logoUrl, { image: true, web: true });

  return (
    <>
      {logo ? (
        <p className={styles.footerIdentity}>
          <img src={logo} alt={footer.name} width={logoWidth} className={styles.footerLogo} />
        </p>
      ) : footer.name ? <p className={styles.footerIdentity}>{footer.name}</p> : null}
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
    fields: { subject: { type: "text" }, preheader: { type: "text" } },
    render: ({ children }) => <div className={styles.page}>{children}</div>,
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
          <EmailHeaderCopy id={id} style={style}>{text as ReactNode}</EmailHeaderCopy>
          <EmailHeaderMetadata id={id} style={style} />
        </Frame>
      ),
    },
    EmailText: {
      label: "Text",
      fields: { name: nameField, style: hiddenStyle, text: textField },
      defaultProps: {
        name: "Text",
        text: "Share something your readers will look forward to.",
        style: emailStyle({ padding: 20 }),
      },
      render: ({ id, name, text, style }) => (
        <Frame id={id} name={name} value={style}>
          <p className={styles.copy}>{text as ReactNode}</p>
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
      fields: { name: nameField, style: hiddenStyle },
      defaultProps: {
        name: "Divider",
        style: emailStyle({ padding: 24, borderWidth: 1 }),
      },
      render: ({ id, name, style }) => {
        const s = normalizedEmailStyle(style);
        return (
          <Frame id={id} name={name} value={s} divider>
            <hr
              style={{
                margin: 0,
                border: 0,
                borderTop: `${Math.max(1, s.borderWidth)}px solid ${s.borderColor}`,
              }}
            />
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
      },
      defaultProps: {
        name: "Email footer",
        text: "The Budgetly Letter\nYour publication address",
        unsubscribeLabel: "Unsubscribe",
        unsubscribeUrl: "{{unsubscribe_url}}",
        style: emailStyle({
          fontSize: 12,
          align: "center",
          color: "#8A91A0",
          background: "#F7F8FA",
          padding: 28,
        }),
      },
      render: ({ id, name, text, unsubscribeLabel, unsubscribeUrl, style, puck }) => (
        <Frame id={id} name={name} value={style}>
          <FooterContent id={id} text={text as ReactNode} label={unsubscribeLabel} url={unsubscribeUrl}
            logoWidth={emailFooterLogoWidth(style.footerLogoWidth)} editing={puck.isEditing} />
        </Frame>
      ),
    },
    EmailColumns: {
      label: "Two columns",
      fields: {
        name: nameField,
        style: hiddenStyle,
        left: { type: "slot", allow: EMAIL_COLUMN_TYPES },
        right: { type: "slot", allow: EMAIL_COLUMN_TYPES },
      },
      defaultProps: {
        name: "Two columns",
        style: emailStyle({ padding: 20, gap: 20 }),
        left: [],
        right: [],
      },
      render: ({ id, name, style, left: Left, right: Right }) => {
        const s = normalizedEmailStyle(style);
        return (
          <Frame id={id} name={name} value={s}>
            <table role="presentation" className={styles.columns}>
              <tbody>
                <tr>
                  <td
                    className={styles.column}
                    style={{
                      paddingRight: s.gap / 2,
                      verticalAlign: s.verticalAlign,
                    }}
                  >
                    <Left minEmptyHeight={100} />
                  </td>
                  <td
                    className={styles.column}
                    style={{
                      paddingLeft: s.gap / 2,
                      verticalAlign: s.verticalAlign,
                    }}
                  >
                    <Right minEmptyHeight={100} />
                  </td>
                </tr>
              </tbody>
            </table>
          </Frame>
        );
      },
    },
  },
};
