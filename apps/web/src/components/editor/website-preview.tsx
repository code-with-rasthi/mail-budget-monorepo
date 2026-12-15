"use client";
import { WEBSITE_WIDTHS, type WebsiteDevice } from "@/puck/shared/responsive-style";
import { deviceIcon, deviceLabel } from "./responsive-inspector";
import { EditorIcon } from "./editor-icon";
import { useEffect, useRef, useState } from "react";
import { Render, type Data } from "@puckeditor/core";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext, type SiteParts } from "@/puck/website/environment";
import { defaultContentLibrary } from "@/content/fixtures";
import { findArticle, publishedArticles } from "@/content/library";
import { useContentLibrary } from "@/content/store";
import type { ArticleDocument } from "@/content/model";
import { useWebsiteTemplate } from "./website-template-context";
import { fallbackArticleLayout } from "@/puck/website/defaults";
import type { WebsiteRoot } from "@/puck/website/model";
import type { WebsitePage } from "./workspace-model";
import styles from "./editor-shell.module.css";
import { draftPreviewHref } from "@/puck/website/page-links";
import { flushWorkspace } from "./workspace-store";
import { isDemoArticle } from "@/content/demo/articles";
import {
  findLogoipsumDemoArticle,
  logoipsumArticlePreviewPath,
  logoipsumDemoArticleHref,
  logoipsumDemoArticles,
  logoipsumLocalDemoArticles,
  logoipsumPreviewPublicationId,
} from "@/puck/website/templates/logoipsum/article-preview";

export function WebsitePreview({
  data,
  parts,
  onClose,
  pages,
  activePageId,
  article,
  articleTemplate,
}: {
  data: Data;
  parts: SiteParts;
  pages: WebsitePage[];
  activePageId?: string;
  article?: ArticleDocument;
  articleTemplate?: Data;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [device, setDevice] = useState<WebsiteDevice>("desktop");
  const scroll = useRef<HTMLDivElement>(null);
  const design = useWebsiteTemplate();
  const hasDemoPages = design?.id === "logoipsum";
  const contentState = useContentLibrary();
  const library = contentState?.library ?? defaultContentLibrary;
  const [location, setLocation] = useState({
    id: activePageId ?? "",
    hash: "",
    visit: 0,
    slug: article?.slug ?? "",
    demo: false,
  });
  const [notice, setNotice] = useState("");
  const currentPage = pages.find((page) => page.id === location.id);
  const currentArticle = location.slug
    ? location.demo
      ? findLogoipsumDemoArticle(location.slug)
      : article?.slug === location.slug
        ? article
        : findArticle(library, location.slug, !!article)
    : undefined;
  const currentDemo = currentArticle && isDemoArticle(currentArticle) ? currentArticle : undefined;
  const currentArticlePath = currentDemo
    ? logoipsumDemoArticleHref(currentDemo)
    : currentArticle ? `/articles/${currentArticle.slug}` : undefined;
  const currentData: Data = currentArticle
    ? (articleTemplate ?? design?.articleTemplate ?? fallbackArticleLayout)
    : !location.id || location.id === activePageId
      ? data
      : (currentPage?.data ?? data);
  function navigate(href: string) {
    if (!href.startsWith("/") || href.startsWith("//")) return false;
    const url = new URL(href, window.location.origin);
    const demoSlug = hasDemoPages && url.pathname.startsWith(logoipsumArticlePreviewPath)
      ? url.pathname.slice(logoipsumArticlePreviewPath.length)
      : undefined;
    const articleSlug = demoSlug ?? url.pathname.match(/^\/articles\/([a-z0-9-]+)\/?$/)?.[1];
    if (articleSlug) {
      if (demoSlug ? !findLogoipsumDemoArticle(demoSlug) : !findArticle(library, articleSlug)) {
        setNotice("This article has not been published locally yet.");
        return true;
      }
      setNotice("");
      setLocation((previous) => ({
        id: "",
        hash: "",
        visit: previous.visit + 1,
        slug: articleSlug,
        demo: Boolean(demoSlug),
      }));
      return true;
    }
    const target = pages.find(
      (page) =>
        page.path === url.pathname.replace(/\/$/, "") ||
        (page.path === "/" && url.pathname === "/"),
    );
    if (!target) {
      setNotice("This link has no page in the local draft yet.");
      return true;
    }
    setNotice("");
    setLocation((previous) => ({
      id: target.id,
      hash: url.hash.slice(1),
      visit: previous.visit + 1,
      slug: "",
      demo: false,
    }));
    return true;
  }
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const target = location.hash
        ? scroll.current?.querySelector<HTMLElement>(
            `[data-website-anchor="${CSS.escape(location.hash)}"]`,
          )
        : null;
      if (target) target.scrollIntoView({ block: "start" });
      else scroll.current?.scrollTo({ top: 0 });
    });
    return () => cancelAnimationFrame(frame);
  }, [location]);
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  const previewData = (currentData.root.props as Partial<WebsiteRoot>)?.partOnly
    ? {
        ...currentData,
        root: { props: { ...currentData.root.props, partOnly: false } },
      }
    : currentData;
  return (
    <dialog
      ref={dialog}
      className={`${styles.emailDialog} ${styles.websiteDialog}`}
      aria-label="Website preview"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className={styles.previewHeader}>
        <div>
          <h2>Website preview</h2>
          <p>
            {currentArticle
              ? `${currentArticle.title} · ${currentArticlePath}`
              : currentPage
                ? `${currentPage.name} · ${currentPage.path}`
                : String(currentData.root.props?.title || "Your Publication")}
          </p>
        </div>
        <div className={styles.previewHeaderActions}>
          <select
            aria-label="Preview page"
            value={currentDemo ? `demo:${currentDemo.slug}` : currentArticle ? `article:${currentArticle.id}` : location.id}
            onChange={(event) => {
              setNotice("");
              const selected = event.target.value;
              const next = selected.startsWith("article:")
                ? library.records.find((record) => record.id === selected.slice(8))
                : undefined;
              const demoSlug = selected.startsWith("demo:") ? selected.slice(5) : "";
              setLocation({
                id: next || demoSlug ? "" : selected,
                hash: "",
                visit: location.visit + 1,
                slug: demoSlug || (next ? ((article ? next.draft : next.published)?.slug ?? "") : ""),
                demo: Boolean(demoSlug),
              });
            }}
          >
            {!activePageId && <option value="">Shared part</option>}
            {pages.map((page) => (
              <option key={page.id} value={page.id}>
                {page.name}
              </option>
            ))}
            <optgroup label="Articles">
              {library.records
                .filter((record) => article || record.published)
                .map((record) => (
                  <option key={record.id} value={`article:${record.id}`}>
                    {(article ? record.draft : record.published)!.title}
                  </option>
                ))}
            </optgroup>
            {hasDemoPages && (
              <optgroup label="Demo articles">
                {logoipsumDemoArticles.map((item) => (
                  <option key={item.id} value={`demo:${item.slug}`}>{item.title}</option>
                ))}
              </optgroup>
            )}
          </select>
          {(["desktop", "tablet", "mobile"] as const).map((item) => (
            <button
              type="button"
              key={item}
              aria-label={`${deviceLabel(item)} website preview`}
              aria-pressed={device === item}
              onClick={() => setDevice(item)}
              title={`${deviceLabel(item)} - ${WEBSITE_WIDTHS[item]}px`}
            >
              <EditorIcon name={deviceIcon(item)} size={16} />
            </button>
          ))}
          <button
            type="button"
            className={styles.closePreview}
            aria-label="Close website preview"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>
      {notice && (
        <div role="status" className={styles.saveNotice}>
          {notice}
        </div>
      )}
      <div ref={scroll} className={styles.websitePreviewScroll}>
        <div
          className={styles.websitePreviewPage}
          style={{ width: WEBSITE_WIDTHS[device], maxWidth: "none" }}
        >
          <WebsiteEnvironmentContext.Provider
            value={{
              articles: currentDemo ? logoipsumDemoArticles : publishedArticles(library, false),
              demoArticles: currentDemo ? logoipsumDemoArticles : hasDemoPages ? logoipsumLocalDemoArticles : undefined,
              placeholderArticles: publishedArticles(library, true),
              article: currentArticle,
              authorProfiles: library.authors,
              articleHref: (post) =>
                `/articles/${library.records.find((record) => record.id === post.id)?.published?.slug ?? post.id}`,
              demoArticleHref: hasDemoPages ? logoipsumDemoArticleHref : undefined,
              publicationId: currentDemo ? logoipsumPreviewPublicationId : "flywill",
              publicationName: hasDemoPages ? design.name : undefined,
              editing: false,
              pagePath: currentArticlePath ?? currentPage?.path ?? "/",
              parts,
              pages,
              newTabHref: (href) => draftPreviewHref(href, pages),
              beforeNewTab: flushWorkspace,
              onNavigate: navigate,
              idPrefix: "preview-",
            }}
          >
            <Render config={websiteConfig} data={previewData} />
          </WebsiteEnvironmentContext.Provider>
        </div>
      </div>
    </dialog>
  );
}
