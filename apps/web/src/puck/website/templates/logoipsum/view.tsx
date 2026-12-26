"use client";

import { Suspense, useState } from "react";
import { useRouter } from "next/navigation";
import { Render } from "@puckeditor/core";
import { WebsiteModalHost } from "@/components/editor/sign-in-modal";
import { templatePreviewHref } from "@/lib/template-preview-path";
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

export function LogoipsumView({ page = "home", article }: {
  page?: "home" | "about" | "newsletter" | "contact" | "privacy" | "advertise";
  article?: DemoArticle;
}) {
  const router = useRouter();
  const current = article
    ? { id: "article", previewPath: logoipsumDemoArticleHref(article), data: logoipsumTemplate.articleTemplate }
    : (pages.find(({ id }) => id === page) ?? pages[0]);
  const [notice, setNotice] = useState("");
  const [showEmail, setShowEmail] = useState(false);
  return (
    <>
      {notice && (
        <div className={styles.notice} role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss preview notice" onClick={() => setNotice("")}>
            ×
          </button>
        </div>
      )}
      <main aria-label="Logoipsum default template preview">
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
            resolveHref: (href) => templatePreviewHref(logoipsumTemplate.previewHref, href),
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
            <WebsiteModalHost>
              <Render config={websiteConfig} data={current.data} />
            </WebsiteModalHost>
          </Suspense>
        </WebsiteEnvironmentContext.Provider>
      </main>
      {article?.emailTemplate && (
        <div className={styles.emailAction}>
          <button type="button" onClick={() => setShowEmail(true)}>Preview email</button>
        </div>
      )}
      {showEmail && article?.emailTemplate && (
        <EmailPreview data={article.emailTemplate} article={article} onClose={() => setShowEmail(false)} />
      )}
    </>
  );
}
