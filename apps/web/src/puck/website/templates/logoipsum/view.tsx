"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Render } from "@puckeditor/core";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { logoipsumTemplate } from "./template";
import { EmailPreview } from "../../../../components/editor/email-preview";
import {
  logoipsumArticlePreviewPath,
  logoipsumDemoArticleHref,
  logoipsumDemoArticles,
  logoipsumPreviewPublicationId,
} from "./article-preview";
import type { DemoArticle } from "../../../../content/demo/articles";
import styles from "./view.module.css";

const pages = logoipsumTemplate.pages.map(({ id, name, path, data }) => ({
  id,
  name,
  path,
  previewPath: logoipsumTemplate.previewHref + (path === "/" ? "" : path),
  data: structuredClone(data),
}));
const previewLinks = pages.map(({ id, name, previewPath }) => ({ id, name, path: previewPath }));
const parts = structuredClone(logoipsumTemplate.parts);
const widths = { desktop: "100%", tablet: "768px", mobile: "375px" };

export function LogoipsumView({ page = "home", article }: {
  page?: "home" | "about" | "newsletter" | "contact" | "privacy" | "advertise";
  article?: DemoArticle;
}) {
  const router = useRouter();
  const current = article
    ? { id: "article", name: "Article detail", previewPath: logoipsumDemoArticleHref(article), data: logoipsumTemplate.articleTemplate }
    : (pages.find(({ id }) => id === page) ?? pages[0]);
  const [device, setDevice] = useState<keyof typeof widths>("desktop");
  const [notice, setNotice] = useState("");
  const [showEmail, setShowEmail] = useState(false);
  return (
    <>
      <header className={styles.toolbar}>
        <div className={styles.title}>
          <Link href="/">← Budgetly</Link>
          <strong>Logoipsum template preview</strong>
          <span>{current.name}</span>
        </div>
        <nav aria-label="Logoipsum preview controls">
          {(["desktop", "tablet", "mobile"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-label={`${item} template preview`}
              aria-pressed={device === item}
              onClick={() => setDevice(item)}
            >
              {item.charAt(0).toUpperCase() + item.slice(1)}
            </button>
          ))}
          {article?.emailTemplate && (
            <button type="button" onClick={() => setShowEmail(true)}>Preview email</button>
          )}
          <Link href="/editor">Open editor ↗</Link>
        </nav>
      </header>
      {notice && (
        <div className={styles.notice} role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss preview notice" onClick={() => setNotice("")}>
            ×
          </button>
        </div>
      )}
      <div className={styles.stage}>
        <main
          className={styles.canvas}
          style={{ width: widths[device] }}
          aria-label="Logoipsum default template preview"
        >
          <WebsiteEnvironmentContext.Provider
            value={{
              articles: logoipsumDemoArticles,
              demoArticles: logoipsumDemoArticles,
              article,
              demoArticleHref: logoipsumDemoArticleHref,
              publicationName: logoipsumTemplate.name,
              publicationId: logoipsumPreviewPublicationId,
              editing: false,
              pagePath: current.previewPath,
              pages: previewLinks,
              parts,
              onNavigate: (href) => {
                const internal = href.match(/^(\/(?!\/)[^?#]*)(.*)$/);
                if (!internal) return false;

                const [, path, suffix] = internal;
                if (path.startsWith(logoipsumArticlePreviewPath)) return false;
                const target = pages.find((item) => item.path === path || item.previewPath === path);
                if (!target) {
                  setNotice("This page will be added in the next Logoipsum template steps.");
                } else if (target.id !== current.id || suffix) {
                  router.push(target.previewPath + suffix);
                } else {
                  window.scrollTo({
                    top: 0,
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                      ? "instant"
                      : "smooth",
                  });
                }
                return true;
              },
            }}
          >
            <Suspense fallback={<p className={styles.notice} role="status">Loading preview...</p>}>
              <Render config={websiteConfig} data={current.data} />
            </Suspense>
          </WebsiteEnvironmentContext.Provider>
        </main>
      </div>
      {showEmail && article?.emailTemplate && (
        <EmailPreview data={article.emailTemplate} article={article} onClose={() => setShowEmail(false)} />
      )}
    </>
  );
}
