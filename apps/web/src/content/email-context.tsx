"use client";
import { createContext, useContext, type ReactElement, type ReactNode } from "react";
import type { ArticleDocument } from "./model";
import { articlePreviewRecord } from "./article-record";
import { AuthorAvatar } from "./author-avatar";
import { WebArticleBody } from "./web-body";
import { contentUrl } from "./render";
import { ARTICLE_HEADER_DETAILS, emailHeaderFieldStyle, emailHeaderFields } from "../puck/newsletter/article-header";
import type { ArticleHeaderField, ArticleHeaderStyles, ArticleHeaderVisibility, EmailHeaderImage, ReadOnlinePosition } from "../puck/newsletter/model";
import { emailFont, emailWeight, normalizedEmailStyle } from "../puck/newsletter/render";
import { resolveEmailStyle } from "../puck/newsletter/email-appearance";
import { useEmailAppearance } from "../puck/newsletter/email-appearance-context";
import type { BlockStyle } from "../components/editor/mock-data";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import styles from "./newsletter-editor.module.css";

export const EmailArticleContext = createContext<ArticleDocument>(articlePreviewRecord.draft);
export const EmailFooterContext = createContext<{ publication: EmailFooterPublication; copy: ReadonlyMap<string, string> } | null>(null);
export const EmailBodyMountContext = createContext<{ id: string; mount: ReactElement } | null>(null);
export const ArticleHeaderContext = createContext<{
  imageOnly: boolean;
  readOnlinePosition: ReadOnlinePosition;
  targetId?: string;
  visibility: ArticleHeaderVisibility;
  styles?: ArticleHeaderStyles;
  image?: EmailHeaderImage;
} | null>(null);

function headerTextStyle(style: BlockStyle) {
  return {
    color: style.color,
    fontFamily: emailFont(style.font, true),
    fontSize: style.fontSize,
    fontWeight: emailWeight(style.weight),
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    textAlign: style.align as "left" | "center" | "right",
  };
}

export function EmailHeaderCopy({ id, style, children }: { id: string; style: BlockStyle; children: ReactNode }) {
  const config = useContext(ArticleHeaderContext);
  const appearance = useEmailAppearance();
  if (config?.imageOnly) return null;
  if (config?.targetId !== id) return <p className={styles.emailHeaderCopy}>{children}</p>;
  if (!config.visibility.headerText) return null;
  const own = resolveEmailStyle(normalizedEmailStyle(emailHeaderFieldStyle("headerText", style, config.styles)), appearance, "EmailHeader");
  return (
    <p className={styles.emailHeaderCopy} data-email-header-field="headerText" style={headerTextStyle(own)}>
      {children}
    </p>
  );
}

export function EmailHeaderMetadata({ id, style, children }: { id: string; style: BlockStyle; children?: ReactNode }) {
  const config = useContext(ArticleHeaderContext);
  const article = useContext(EmailArticleContext);
  const appearance = useEmailAppearance();
  if (config?.targetId !== id) return children ?? null;
  const fields = emailHeaderFields(article, config.visibility, config.image);
  const cover = contentUrl(fields.cover?.src, { web: true, image: true });
  const href = contentUrl(fields.publicHref, { web: true });
  const details = ARTICLE_HEADER_DETAILS.filter((field) => fields[field]);
  const fieldStyle = (field: ArticleHeaderField) =>
    resolveEmailStyle(normalizedEmailStyle(emailHeaderFieldStyle(field, style, config.styles)), appearance, field);
  const image = fieldStyle("cover");
  const linkFirst = config.readOnlinePosition === "top";
  const top = config.imageOnly || linkFirst ? "0" : "12px";
  const margins = image.align === "left" ? `${top} auto 0 0` : image.align === "right" ? `${top} 0 0 auto` : `${top} auto 0`;
  const link = headerTextStyle(fieldStyle("readOnline"));
  const readOnline = href && (
    <p className={styles.emailByline} style={{ textAlign: link.textAlign }}>
      <a href={href} data-email-header-field="readOnline" style={{ ...link, textDecoration: "underline" }}
        onClick={(event) => event.preventDefault()}>Read online</a>
    </p>
  );
  return (
    <div className={styles.emailHeaderMetadata}>
      {linkFirst && readOnline}
      {children}
      {fields.title && (
        <h1 data-email-header-field="title" style={headerTextStyle(fieldStyle("title"))}>{fields.title}</h1>
      )}
      {fields.subtitle && (
        <p className={styles.emailSubtitle} data-email-header-field="subtitle" style={headerTextStyle(fieldStyle("subtitle"))}>
          {fields.subtitle}
        </p>
      )}
      {!!details.length && (
        <p className={styles.emailByline} style={{ textAlign: fieldStyle("authors").align as "left" | "center" | "right" }}>
          {details.map((field, index) => (
            <span key={field}>
              {index > 0 && <span aria-hidden="true"> {field === "date" ? "|" : "·"} </span>}
              <span data-email-header-field={field} style={headerTextStyle(fieldStyle(field))}>
                {field === "authors" && !!fields.avatars.length && (
                  <span className={styles.emailAvatars} aria-hidden="true">
                    {fields.avatars.map((profile) => (
                      <AuthorAvatar key={`${profile.id}:${profile.avatarUrl}`} profile={profile} size={24} />
                    ))}
                  </span>
                )}
                {fields[field]}
              </span>
            </span>
          ))}
        </p>
      )}
      {cover && (
        // The email renderer uses the same authored image as an email-compatible img.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt={fields.cover?.alt ?? ""} data-email-header-field="cover" className={styles.emailCover}
          style={{ width: image.width, borderRadius: image.radius, margin: margins }} />
      )}
      {!linkFirst && readOnline}
    </div>
  );
}

export function EmailArticleCanvas({
  id, style, showTitle, showMeta,
}: { id: string; style: BlockStyle; showTitle: boolean; showMeta: boolean }) {
  const article = useContext(EmailArticleContext);
  const editor = useContext(EmailBodyMountContext);
  const header = useContext(ArticleHeaderContext);
  return (
    <>
      {header ? <EmailHeaderMetadata id={id} style={style} /> : (
        <div className={styles.emailHeaderMetadata}>
          {showTitle !== false && <h1>{article.title}</h1>}
          {showMeta !== false && (
            <p className={styles.emailByline}>{article.author} · {article.readingMinutes} min read</p>
          )}
        </div>
      )}
      {editor?.id === id ? editor.mount : <WebArticleBody data={article.body} target="email" />}
    </>
  );
}
