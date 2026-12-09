"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Render } from "@puckeditor/core";
import { useContentLibrary } from "./store";
import { findArticle, publishedArticles } from "./library";
import { useWorkspace } from "../components/editor/workspace-store";
import { WebsiteEnvironmentContext } from "../puck/website/environment";
import { websiteConfig } from "../puck/website/config";
import { cloudlineArticle } from "../puck/website/templates/cloudline/article";
import styles from "./content.module.css";
export function LocalArticleView({ slug }: { slug: string }) {
  const content = useContentLibrary();
  const workspace = useWorkspace()?.workspace;
  const [location, setLocation] = useState({ pageId: "", hash: "" });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (location.hash)
        root.current
          ?.querySelector<HTMLElement>(`[data-website-anchor="${CSS.escape(location.hash)}"]`)
          ?.scrollIntoView({ block: "start" });
      else window.scrollTo({ top: 0 });
    });
    return () => cancelAnimationFrame(frame);
  }, [location]);
  if (!content || !workspace) return <p>Loading local article…</p>;
  const article = findArticle(content.library, slug);
  if (!article)
    return (
      <main className={styles.empty}>
        <h1>Article unavailable</h1>
        <p>This article has not been published on this browser.</p>
        <Link href="/content">Go to articles</Link>
      </main>
    );
  const page = workspace.pages.find((page) => page.id === location.pageId);
  const data = page?.data ?? workspace.articleTemplate ?? cloudlineArticle;
  return (
    <>
      <header className={styles.localArticle}>
        <Link href="/content">← Write articles</Link>
        <Link href="/editor">Edit templates</Link>
        <span>Local website preview · Saved on this browser</span>
      </header>
      {content.error && (
        <p className={styles.error} role="alert">
          {content.error}
        </p>
      )}
      <WebsiteEnvironmentContext.Provider
        value={{
          article,
          authorProfiles: content.library.authors,
          articles: publishedArticles(content.library, false),
          placeholderArticles: publishedArticles(content.library, true),
          articleHref: (post) =>
            `/articles/${content.library.records.find((record) => record.id === post.id)?.published?.slug ?? post.id}`,
          publicationId: "flywill",
          editing: false,
          parts: workspace.parts,
          pages: workspace.pages,
          pagePath: page?.path ?? `/articles/${article.slug}`,
          onNavigate: (href) => {
            if (!href.startsWith("/") || href.startsWith("//")) return false;
            const url = new URL(href, window.location.origin);
            if (/^\/articles\//.test(url.pathname)) return false;
            const next = workspace.pages.find((page) => page.path === url.pathname);
            if (!next) return false;
            setLocation({ pageId: next.id, hash: url.hash.slice(1) });
            return true;
          },
        }}
      >
        <div ref={root}>
          <Render config={websiteConfig} data={data} />
        </div>
      </WebsiteEnvironmentContext.Provider>
    </>
  );
}
