"use client";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import { Render } from "@puckeditor/core";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext } from "@/puck/website/environment";
import { draftPreviewHref } from "@/puck/website/page-links";
import { createWorkspaceRepository, WORKSPACE_KEY } from "./workspace-model";
import { useContentLibrary } from "@/content/store";
import { defaultContentLibrary } from "@/content/fixtures";
import { publishedArticles } from "@/content/library";
import { logoipsumDemoArticleHref, logoipsumLocalDemoArticles } from "@/puck/website/templates/logoipsum/article-preview";

const subscribe = (callback: () => void) => {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
};
const read = () => {
  try {
    return localStorage.getItem(WORKSPACE_KEY) || "";
  } catch {
    return "unavailable";
  }
};
export function StandaloneDraftPreview() {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const loaded = useMemo(() => {
    if (raw === null) return null;
    try {
      return createWorkspaceRepository(window.localStorage).load();
    } catch {
      return null;
    }
  }, [raw]);
  const content = useContentLibrary();
  const library = content?.library || defaultContentLibrary;
  const workspace = loaded?.workspace;
  const id = raw !== null ? new URL(window.location.href).searchParams.get("page") : null;
  const page = workspace?.pages.find((item) => item.id === id);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!page) return;
    const frame = requestAnimationFrame(() => {
      let hash = window.location.hash.slice(1);
      try {
        hash = decodeURIComponent(hash);
      } catch {
        // Malformed external hashes should not prevent the page from rendering.
      }
      if (hash)
        main.current
          ?.querySelector<HTMLElement>(`[data-website-anchor="${CSS.escape(hash)}"]`)
          ?.scrollIntoView();
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);
  if (raw === null) return <p role="status">Loading saved website preview…</p>;
  if (!workspace || !page)
    return (
      <main style={{ padding: 40, fontFamily: "Arial,sans-serif" }}>
        <h1>Saved page unavailable</h1>
        <p>Save this website in the editor on the same browser, then open the page again.</p>
        <Link href="/editor">Return to the editor</Link>
      </main>
    );
  return (
    <WebsiteEnvironmentContext.Provider
      value={{
        articles: publishedArticles(library, false),
        placeholderArticles: publishedArticles(library, true),
        authorProfiles: library.authors,
        demoArticleHref: workspace.templateId === "logoipsum" ? logoipsumDemoArticleHref : undefined,
        demoArticles: workspace.templateId === "logoipsum" ? logoipsumLocalDemoArticles : undefined,
        publicationId: "flywill",
        editing: false,
        pages: workspace.pages,
        parts: workspace.parts,
        pagePath: page.path,
        newTabHref: (href) => draftPreviewHref(href, workspace.pages),
        onNavigate: (href) => {
          const target = draftPreviewHref(href, workspace.pages);
          if (target === href) return false;
          window.location.assign(target);
          return true;
        },
      }}
    >
      <main ref={main} aria-label={`${page.name} saved draft preview`}>
        <Render config={websiteConfig} data={page.data} />
      </main>
    </WebsiteEnvironmentContext.Provider>
  );
}
