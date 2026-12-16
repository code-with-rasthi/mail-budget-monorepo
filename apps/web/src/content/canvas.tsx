"use client";
import { createContext, useContext, type ReactNode } from "react";
import { Render } from "@puckeditor/core";
import type { ArticleDocument } from "./model";
import type { NewsletterData } from "../puck/newsletter/model";
import { newsletterConfig } from "../puck/newsletter/config";
import { emailFont, normalizedEmailStyle } from "../puck/newsletter/render";
import { paddingStyles } from "../puck/shared/padding";
import styles from "./newsletter-editor.module.css";

const fragments: typeof newsletterConfig = {
  ...newsletterConfig,
  root: {
    ...newsletterConfig.root,
    render: ({ children }) => <>{children}</>,
  },
};
export const NewsletterCanvasContext = createContext<{
  email: NewsletterData;
  article: ArticleDocument;
} | null>(null);
export function NewsletterBodyCanvas({ children }: { children: ReactNode }) {
  const context = useContext(NewsletterCanvasContext);
  if (!context) return <>{children}</>;
  const { email, article } = context;
  const index = email.content.findIndex((node) => node.type === "EmailArticleBody");
  const body = index < 0 ? undefined : email.content[index];
  const settings = body?.type === "EmailArticleBody" ? body.props : undefined;
  const before =
    index < 0
      ? email.content.filter((node) => node.type === "EmailHeader")
      : email.content.slice(0, index);
  const after =
    index < 0
      ? email.content.filter((node) => node.type === "EmailFooter")
      : email.content.slice(index + 1);
  const style = normalizedEmailStyle(settings?.style);
  const part = (content: NewsletterData["content"]) => ({
    root: email.root,
    content,
  });
  return (
    <div className={styles.emailPaper}>
      <div inert className={styles.layoutPreview}>
        <Render config={fragments} data={part(before)} />
      </div>
      <div style={{ ...paddingStyles(style), background: style.background }}>
        {settings?.showTitle !== false && (
          <h1 className={styles.articleTitle} style={{ color: style.color, fontFamily: emailFont(style.font) }}>
            {article.title}
          </h1>
        )}
        {settings?.showMeta !== false && (
          <p className={styles.articleMeta}>
            {article.author} · {article.readingMinutes} min read
          </p>
        )}
        {children}
      </div>
      <div inert className={styles.layoutPreview}>
        <Render config={fragments} data={part(after)} />
      </div>
    </div>
  );
}
