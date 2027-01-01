import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
import { puckColorField } from "@/components/editor/editor-slots";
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
  emailBannerStyle,
  bannerFrameStyle,
  emailCanvasColor,
  emailFooterGradient,
  normalizedEmailStyle,
  emailUrl,
  emailWeight,
  emailFont,
} from "./render";
import { emailButtonMargin } from "./email-style";
import { NEW_EMAIL_BUTTON } from "../shared/button-presets";
import styles from "./newsletter-blocks.module.css";
import { ArticleHeaderContext, EmailArticleContext, EmailArticleCanvas, EmailFooterContext, EmailHeaderCopy, EmailHeaderMetadata } from "../../content/email-context";
import { EmailMastheadCanvas } from "../../content/email-masthead-canvas";
import { MastheadMediaDialog } from "../../content/email-masthead-picker";
import { existingEmailMasthead, headerPhotoPatch, isPlainMasthead } from "./masthead";
import { emailHeaderFieldStyle } from "./article-header";
import { contentUrl, contentImageUrl } from "../../content/render";
import { DividerRule } from "../../components/editor/divider-rule";
import { InlineCopy } from "../../components/editor/inline-copy-view";
import { EditorImage } from "../../components/editor/editor-image-view";
import { newsletterColumnWidths } from "../../content/columns";
import { COLUMN_SLOTS } from "../shared/columns";
import { EMAIL_FOOTER_BRAND, emailFooterContent, emailFooterInset, emailFooterLogoWidth } from "./footer";
import { socialIconPath, socialIconSize, socialLinks } from "./social-links";

import { AuthorAvatar } from "../../content/author-avatar";
import { emailWidget } from "./post-sections";
import { EMAIL_SECTION_TYPES, isDynamicImage, widgetNames, widgetTypes, widgetValue, type EmailWidgetType } from "./widgets";
import { readEmailAppearance, resolveEmailStyle } from "./email-appearance";
import { EmailAppearanceContext, useEmailAppearance } from "./email-appearance-context";
import { resolvePaletteColor } from "../shared/palette";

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

export const POST_LAYOUT_BLOCKS: EditorBlockOption[] = [
  { type: "EmailSection", kind: "section", name: "Section", description: "An email-only row", slots: ["content"] },
  { type: "EmailContainer", kind: "section", name: "Container", description: "Group email elements", slots: ["content"] },
  { type: "EmailHeading", kind: "text", name: "Heading", description: "An email-only heading" },
  { type: "EmailSpacer", kind: "divider", name: "Spacer", description: "Vertical space" },
  ...NEWSLETTER_BLOCKS.filter(({ type }) => !["EmailHeader", "EmailFooter", "EmailArticleBody"].includes(type)),
  ...widgetTypes.map((type): EditorBlockOption => ({
    type, name: widgetNames[type], description: "Dynamic email widget",
    kind: isDynamicImage(type) ? "image" : ["EmailReadOnline", "EmailUnsubscribe"].includes(type) ? "button" : "text",
  })),
];

function textStyle(s: BlockStyle): CSSProperties {
  return {
    fontFamily: emailFont(s.font, true),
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
  type = "",
}: {
  id: string;
  name: string;
  value: BlockStyle;
  children: ReactNode;
  divider?: boolean;
  inset?: number;
  footer?: boolean;
  type?: string;
}) {
  const appearance = useEmailAppearance();
  const s = resolveEmailStyle(normalizedEmailStyle(value), appearance, type);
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

function Widget({ type, label, style }: { type: EmailWidgetType; label?: string; style: BlockStyle }) {
  const article = useContext(EmailArticleContext);
  const publication = useContext(EmailFooterContext)?.publication;
  const value = widgetValue(type, article, publication, label);
  const s = normalizedEmailStyle(style);
  const src = contentUrl(value.src, { web: true, image: true });
  if (src) return (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={value.text} src={src} className={styles.image} style={{
      maxWidth: s.widthMode === "Fixed" ? s.width : "100%", borderRadius: s.radius,
      margin: s.align === "center" ? "0 auto" : s.align === "right" ? "0 0 0 auto" : "0",
    }} />
  );
  if (!value.text || type === "EmailCover" || value.href === "")
    return <span className={styles.widgetPlaceholder} title="Shown when this information is available">{widgetNames[type]}</span>;
  return (
    <div className={styles.copy} style={{ textDecoration: value.href ? "underline" : undefined }}>
      {value.authors?.map((profile) => <AuthorAvatar key={profile.id} profile={profile} size={24} />)}
      {value.text}
    </div>
  );
}

const hiddenStyle = { type: "custom" as const, render: () => <></> };
const nameField = { type: "text" as const };
const textField = { type: "textarea" as const, contentEditable: true };

function widgetConfig(type: EmailWidgetType): Config<NewsletterProps>["components"]["EmailPostTitle"] {
  const name = widgetNames[type];
  const link = type === "EmailReadOnline" || type === "EmailUnsubscribe";
  const { style } = emailWidget(type, "").props;
  return {
    label: name,
    fields: { name: nameField, style: hiddenStyle, label: hiddenStyle },
    defaultProps: { name, style, ...(link ? { label: name } : {}) },
    render: ({ id, name, label, style }) => (
      <Frame id={id} name={name} value={style} type={type}><Widget type={type} label={label} style={style} /></Frame>
    ),
  };
}

const widgets = Object.fromEntries(widgetTypes.map((type) => [type, widgetConfig(type)])) as
  Pick<Config<NewsletterProps>["components"], EmailWidgetType>;

const HeaderSectionContext = createContext<{ id?: string; imageId?: string; visible: boolean } | null>(null);

function groupConfig(section: boolean): Config<NewsletterProps>["components"]["EmailSection"] {
  const label = section ? "Section" : "Container";
  return {
    label,
    fields: { name: nameField, style: hiddenStyle, content: { type: "slot", allow: EMAIL_SECTION_TYPES } },
    defaultProps: { name: label, style: emailStyle({ padding: section ? 20 : 12, background: "transparent" }), content: [] },
    render: function EmailGroup({ id, name, style, content: Content }) {
      const header = useContext(HeaderSectionContext);
      const isHeader = section && id === header?.id;
      if (isHeader && !header.visible) return <div hidden data-hidden-email-header />;
      return (
        <Frame id={id} name={isHeader ? "Header" : name} value={style} footer inset={section ? emailFooterInset(style.footerInset) : 0}>
          <Content minEmptyHeight={48} />
        </Frame>
      );
    },
  };
}

export const newsletterConfig: Config<NewsletterProps, EmailDetails> = {
  root: {
    defaultProps: {
      subject: "A fresh perspective for your week",
      preheader: "A few good ideas, delivered with care.",
    },
    fields: { subject: { type: "text" }, preheader: { type: "text" }, canvasColor: puckColorField("Canvas color") },
    render: ({ children, canvasColor, emailAppearance, showHeader, headerSectionId, headerImageId }) => {
      const appearance = readEmailAppearance(emailAppearance);
      return (
        <EmailAppearanceContext.Provider value={appearance}>
          <HeaderSectionContext.Provider value={{ id: headerSectionId, imageId: headerImageId, visible: showHeader !== false }}>
            <div className={styles.page} style={{
              backgroundColor: resolvePaletteColor(emailCanvasColor(canvasColor) ?? "#FFFFFF", appearance),
              "--email-link-color": resolvePaletteColor("#2370d5", appearance),
            } as CSSProperties}>{children}</div>
          </HeaderSectionContext.Provider>
        </EmailAppearanceContext.Provider>
      );
    },
  },
  components: {
    ...widgets,
    EmailSection: groupConfig(true),
    EmailContainer: groupConfig(false),
    EmailSpacer: {
      label: "Spacer",
      fields: { name: nameField, style: hiddenStyle, size: hiddenStyle },
      defaultProps: { name: "Spacer", size: 24, style: emailStyle({ padding: 0, background: "transparent" }) },
      render: ({ id, name, style, size }) => <Frame id={id} name={name} value={style}><div style={{ height: size }} /></Frame>,
    },
    EmailHeading: {
      label: "Heading",
      fields: { name: nameField, style: hiddenStyle, text: hiddenStyle, inlineContent: hiddenStyle },
      defaultProps: { name: "Heading", text: "Your heading", style: emailStyle({ padding: 8, background: "transparent", fontSize: 24, weight: "Bold" }) },
      render: ({ id, name, style, text, inlineContent, puck }) => (
        <Frame id={id} name={name} value={style} type="EmailHeading">
          <InlineCopy id={id} editing={puck.isEditing} as="h2" className={styles.copy} text={text} html={inlineContent?.html} />
        </Frame>
      ),
    },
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
      fields: { name: nameField, style: hiddenStyle, text: textField, masthead: hiddenStyle },
      defaultProps: {
        name: "Email header",
        text: "THE PUBLINN LETTER",
        style: emailStyle({
          fontSize: 14,
          weight: "Bold",
          letterSpacing: 2,
          color: "#D76A4B",
          padding: 28,
        }),
      },
      render: function EmailHeader({ id, name, text, style, masthead }) {
        const header = useContext(ArticleHeaderContext);
        return (
          <Frame id={id} name={name} value={style} type="EmailHeader">
            {masthead && header?.imageOnly && header.targetId === id ? (
              <EmailMastheadCanvas value={masthead} image={header.image ?? { src: "", alt: "" }}
                style={normalizedEmailStyle({ ...emailHeaderFieldStyle("cover", style, header.styles), widthMode: "Fixed" })} />
            ) : (
              <EmailHeaderMetadata id={id} style={style}>
                <EmailHeaderCopy id={id} style={style}>{text as ReactNode}</EmailHeaderCopy>
              </EmailHeaderMetadata>
            )}
          </Frame>
        );
      },
    },
    EmailText: {
      label: "Text",
      fields: {
        name: nameField,
        style: hiddenStyle,
        text: hiddenStyle,
        inlineContent: hiddenStyle,
      },
      defaultProps: {
        name: "Text",
        text: "Share something your readers will look forward to.",
        style: emailStyle({ padding: 20 }),
      },
      render: ({ id, name, text, style, inlineContent, puck }) => (
        <Frame id={id} name={name} value={style}>
          <InlineCopy id={id} editing={puck.isEditing} compact text={text} html={inlineContent?.html} />
        </Frame>
      ),
    },
    EmailImage: {
      label: "Image",
      fields: { name: nameField, style: hiddenStyle, src: { type: "text" }, masthead: hiddenStyle, bannerStyle: hiddenStyle },
      defaultProps: {
        name: "Image",
        src: DEFAULT_EMAIL_IMAGE,
        style: emailStyle({ padding: 24, alt: "Your newsletter image" }),
      },
      render: function EmailImage({ id, name, src, style, masthead, bannerStyle, href, puck }) {
        const header = useContext(HeaderSectionContext);
        const appearance = useEmailAppearance();
        const isHeader = !!masthead || !!bannerStyle || header?.imageId === id;
        const s = normalizedEmailStyle(style);
        const url = contentImageUrl(src, { web: true, allowLocal: true });
        const link = emailUrl(href);
        const image = { src, alt: s.alt };
        const design = masthead ?? existingEmailMasthead;
        const box = bannerStyle ? resolveEmailStyle(
          emailBannerStyle(s, bannerStyle, isPlainMasthead(design)), appearance, "EmailImage",
        ) : undefined;
        const picture = (
          <EditorImage id={id} editing={puck.isEditing} src={url} alt={s.alt} className={styles.image}
            style={{
              maxWidth: s.widthMode === "Fixed" ? s.width : "100%",
              margin: s.align === "center" ? "0 auto" : s.align === "right" ? "0 0 0 auto" : "0",
              borderRadius: s.radius,
            }}
            canCrop={design.mode === "photo"}
            renderReplacement={isHeader ? (replace, close) => (
              <MastheadMediaDialog kind="photo" selected={image} backgroundColor={design.backgroundColor}
                colorMode={design.mode === "color"} onClose={close}
                onSelect={(photo) => {
                  replace({
                    ...headerPhotoPatch({ src, style }, photo),
                    ...(masthead && { masthead: { ...masthead, mode: "photo" } }),
                  });
                  close();
                }}
                onColor={(backgroundColor) => {
                  replace({ masthead: { ...design, mode: "color", backgroundColor } });
                  close();
                }} />
            ) : undefined}
            fallback={<div className={styles.missingImage}>Choose an image URL</div>}>
            {(masthead || box) && <EmailMastheadCanvas value={design} image={image} style={s} box={box} />}
          </EditorImage>
        );
        return (
          <Frame id={id} name={name} value={box ? bannerFrameStyle(s) : s}>
            {link && (url || masthead || box) ? (
              <a href={link} onClick={(event) => { if (puck.isEditing) event.preventDefault(); }}
                style={{ display: "block" }}>{picture}</a>
            ) : picture}
          </Frame>
        );
      },
    },
    EmailButton: {
      label: "Button",
      fields: { name: nameField, style: hiddenStyle },
      defaultProps: {
        name: "Button",
        style: emailStyle({ ...NEW_EMAIL_BUTTON }),
      },
      render: function EmailButton({ id, name, style, puck }) {
        const s = resolveEmailStyle(normalizedEmailStyle(style), useEmailAppearance(), "EmailButton");
        return (
          <div
            data-budgetly-block-id={id}
            aria-label={name}
            style={{
              padding: Object.values(emailButtonMargin(s)).map((side) => `${side}px`).join(" "),
              textAlign: s.align as CSSProperties["textAlign"],
            }}
          >
            <a
              href={emailUrl(s.url) ?? undefined}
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
      render: function EmailDivider({ id, name, style, label }) {
        const s = resolveEmailStyle(normalizedEmailStyle(style), useEmailAppearance(), "EmailDivider");
        return (
          <Frame id={id} name={name} value={style} divider>
            <DividerRule label={label} value={s} />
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
        text: "The Publinn Letter\nYour publication address",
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
      render: function EmailSocialLinks({ id, name, style, profiles, display, iconTone, iconSize, puck }) {
        const s = resolveEmailStyle(normalizedEmailStyle(style), useEmailAppearance(), "EmailSocialLinks");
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
