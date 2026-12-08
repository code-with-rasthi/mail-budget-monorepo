"use client";
import { useEffect, useRef, useState } from "react";
import { Render, type Data } from "@puckeditor/core";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext, type SiteParts } from "@/puck/website/environment";
import { demoArticles } from "@/puck/website/templates/flywill/data";
import type { WebsiteRoot } from "@/puck/website/model";
import type { WebsitePage } from "./workspace-model";
import styles from "./editor-shell.module.css";

export function WebsitePreview({
  data,
  parts,
  onClose,
  pages,
  activePageId,
}: {
  data: Data;
  parts: SiteParts;
  pages: WebsitePage[];
  activePageId?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [phone, setPhone] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const [location, setLocation] = useState({ id: activePageId ?? "", hash: "", visit: 0 });
  const [notice, setNotice] = useState("");
  const currentPage = pages.find((page) => page.id === location.id);
  const currentData =
    !location.id || location.id === activePageId ? data : (currentPage?.data ?? data);
  function navigate(href: string) {
    if (!href.startsWith("/") || href.startsWith("//")) return false;
    const url = new URL(href, window.location.origin);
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
    ? { ...currentData, root: { props: { ...currentData.root.props, partOnly: false } } }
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
            {currentPage
              ? `${currentPage.name} · ${currentPage.path}`
              : String(currentData.root.props?.title || "Flywill AI")}
          </p>
        </div>
        <div className={styles.previewHeaderActions}>
          <select
            aria-label="Preview page"
            value={location.id}
            onChange={(event) => {
              setNotice("");
              setLocation({ id: event.target.value, hash: "", visit: location.visit + 1 });
            }}
          >
            {!activePageId && <option value="">Shared part</option>}
            {pages.map((page) => (
              <option key={page.id} value={page.id}>
                {page.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label="Desktop website preview"
            aria-pressed={!phone}
            onClick={() => setPhone(false)}
          >
            Desktop
          </button>
          <button
            type="button"
            aria-label="Phone website preview"
            aria-pressed={phone}
            onClick={() => setPhone(true)}
          >
            Phone
          </button>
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
        <div className={styles.websitePreviewPage} style={{ width: phone ? 375 : "100%" }}>
          <WebsiteEnvironmentContext.Provider
            value={{
              articles: demoArticles,
              publicationId: "flywill",
              editing: false,
              parts,
              pages,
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
