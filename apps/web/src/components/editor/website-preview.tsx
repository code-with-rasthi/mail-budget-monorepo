"use client";
import { WEBSITE_WIDTHS, type WebsiteDevice } from "@/puck/shared/responsive-style";
import { deviceIcon, deviceLabel } from "./responsive-inspector";
import { EditorIcon } from "./editor-icon";
import { useEffect, useRef, useState } from "react";
import { Render, type Data } from "@puckeditor/core";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext, type SiteParts } from "@/puck/website/environment";
import { emptyContentLibrary } from "@/content/fixtures";
import type { Article } from "@/puck/website/queries";
import { findArticle, publishedArticles } from "@/content/library";
import { useContentLibrary } from "@/content/store";
import type { ArticleDocument } from "@/content/model";
import type { PaywallPreview } from "@/puck/website/article-paywall";
import { useWebsiteTemplate } from "./website-template-context";
import { fallbackArticleLayout } from "@/puck/website/defaults";
import type { WebsiteRoot } from "@/puck/website/model";
import type { WebsitePage } from "./workspace-model";
import styles from "./editor-shell.module.css";
import { draftPreviewHref } from "@/puck/website/page-links";
import { flushWorkspace } from "./workspace-store";
import { WebsiteModalHost } from "./sign-in-modal";
import { AccountPreviewSwitch, accountPageConfig } from "./my-account";
import { MY_ACCOUNT, MY_ACCOUNT_PATH, accountPageFromHeader, type AccountPreviewState } from "./my-account-model";

const accountConfig = accountPageConfig(websiteConfig);

export function WebsitePreview({
  data,
  parts,
  onClose,
  pages,
  activePageId,
  article,
  articleTemplate,
  paywallPreview,
  accountPreview,
  publicationPosts,
  articleOnly = false,
}: {
  data: Data;
  parts: SiteParts;
  pages: WebsitePage[];
  activePageId?: string;
  article?: ArticleDocument;
  articleTemplate?: Data;
  paywallPreview?: PaywallPreview;
  accountPreview?: { state: AccountPreviewState; onChange: (state: AccountPreviewState) => void };
  publicationPosts?: { publicationId: string; articles: Article[] };
  /** The pages came without their content, so only the article can be shown. */
  articleOnly?: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [device, setDevice] = useState<WebsiteDevice>("desktop");
  const scroll = useRef<HTMLDivElement>(null);
  const design = useWebsiteTemplate();
  const contentState = useContentLibrary();
  const library = publicationPosts ? emptyContentLibrary : contentState?.library ?? emptyContentLibrary;
  const [location, setLocation] = useState({
    id: activePageId ?? "",
    hash: "",
    visit: 0,
    slug: article?.slug ?? "",
  });
  const [notice, setNotice] = useState("");
  const currentPage = pages.find((page) => page.id === location.id);
  const currentArticle = location.slug
    ? article?.slug === location.slug ? article : findArticle(library, location.slug, !!article)
    : undefined;
  const currentArticlePath = currentArticle ? `/articles/${currentArticle.slug}` : undefined;
  const account = !!accountPreview && location.id === MY_ACCOUNT;
  const currentData: Data = currentArticle
    ? (articleTemplate ?? design?.articleTemplate ?? fallbackArticleLayout)
    : !location.id || location.id === activePageId
      ? data
      : account ? accountPageFromHeader(parts.header) : (currentPage?.data ?? data);
  function navigate(href: string) {
    if (!href.startsWith("/") || href.startsWith("//")) return false;
    const url = new URL(href, window.location.origin);
    if (publicationPosts && url.pathname === "/content") return false;
    const articleSlug = url.pathname.match(/^\/articles\/([a-z0-9-]+)\/?$/)?.[1];
    if (articleSlug) {
      if (!findArticle(library, articleSlug)) {
        setNotice("This article has not been published locally yet.");
        return true;
      }
      setNotice("");
      setLocation((previous) => ({
        id: "",
        hash: "",
        visit: previous.visit + 1,
        slug: articleSlug,
      }));
      return true;
    }
    if (articleOnly) {
      setNotice("You can only preview the post here.");
      return true;
    }
    if (accountPreview && url.pathname.replace(/\/$/, "") === MY_ACCOUNT_PATH) {
      setNotice("");
      setLocation((previous) => ({ id: MY_ACCOUNT, hash: "", visit: previous.visit + 1, slug: "" }));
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
    }));
    return true;
  }
  const paywallWidth = paywallPreview && currentArticle ? WEBSITE_WIDTHS[device] : undefined;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const target = location.hash
        ? scroll.current?.querySelector<HTMLElement>(
            `[data-website-anchor="${CSS.escape(location.hash)}"]`,
          )
        : null;
      if (target) target.scrollIntoView({ block: "start" });
      else if (paywallWidth)
        scroll.current?.querySelector("[data-paywall-prompt]")?.scrollIntoView({ block: "center" });
      else scroll.current?.scrollTo({ top: 0 });
    });
    return () => cancelAnimationFrame(frame);
  }, [location, paywallWidth]);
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
            value={currentArticle ? `article:${currentArticle.id}` : location.id}
            onChange={(event) => {
              setNotice("");
              const selected = event.target.value;
              const next = selected.startsWith("article:")
                ? library.records.find((record) => record.id === selected.slice(8))
                : undefined;
              setLocation({
                id: next || selected === `article:${article?.id}` ? "" : selected,
                hash: "",
                visit: location.visit + 1,
                slug: next
                  ? ((article ? next.draft : next.published)?.slug ?? "")
                  : selected === `article:${article?.id}` ? article?.slug ?? "" : "",
              });
            }}
          >
            {!activePageId && !articleOnly && <option value="">Shared part</option>}
            {accountPreview && <option value={MY_ACCOUNT}>My account</option>}
            {!articleOnly && pages.map((page) => (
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
            {article && !library.records.some((record) => record.id === article.id) && (
              <option value={`article:${article.id}`}>{article.title}</option>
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
      {accountPreview && <AccountPreviewSwitch value={accountPreview.state} onChange={accountPreview.onChange} />}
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
              articles: publicationPosts?.articles ?? publishedArticles(library),
              ownPosts: !!publicationPosts?.articles.length,
              article: currentArticle,
              paywallPreview: currentArticle ? paywallPreview : undefined,
              accountTier: accountPreview?.state === "signed-out" ? undefined : accountPreview?.state,
              previewSignedOutAccount: accountPreview?.state === "signed-out",
              authorProfiles: library.authors,
              articleHref: (post) => publicationPosts ? post.href
                : `/articles/${library.records.find((record) => record.id === post.id)?.published?.slug ?? post.id}`,
              publicationId: publicationPosts?.publicationId ?? "flywill",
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
            <WebsiteModalHost viewportWidth={WEBSITE_WIDTHS[device]}>
              <Render config={account ? accountConfig : websiteConfig} data={previewData} />
            </WebsiteModalHost>
          </WebsiteEnvironmentContext.Provider>
        </div>
      </div>
    </dialog>
  );
}
