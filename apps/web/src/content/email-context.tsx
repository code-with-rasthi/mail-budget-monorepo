"use client";
import { createContext, useContext } from "react";
import type { ArticleDocument } from "./model";
import { defaultContentLibrary } from "./fixtures";
import { WebArticleBody } from "./web-body";
export const EmailArticleContext = createContext<ArticleDocument>(
  defaultContentLibrary.records[0].draft,
);
export function EmailArticleCanvas({
  showTitle,
  showMeta,
}: {
  showTitle: boolean;
  showMeta: boolean;
}) {
  const article = useContext(EmailArticleContext);
  return (
    <>
      {showTitle && (
        <h1 style={{ fontSize: 28, lineHeight: 1.25, margin: "0 0 16px" }}>{article.title}</h1>
      )}
      {showMeta && (
        <p style={{ fontSize: 12, color: "#75859a" }}>
          {article.author} · {article.readingMinutes} min read
        </p>
      )}
      <WebArticleBody data={article.body} />
    </>
  );
}
