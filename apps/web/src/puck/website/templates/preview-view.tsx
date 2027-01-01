"use client";

import type { Data } from "@puckeditor/core";
import { WebsiteRender } from "@/puck/website/render";
import dynamic from "next/dynamic";
import { useState } from "react";
import { WebsiteModalHost } from "@/components/editor/sign-in-modal";
import { DEMO_PUBLICATION_ID } from "@/content/demo/articles";
import type { ArticleDocument } from "@/content/model";
import { templatePreviewHref } from "@/lib/template-preview-path";
import { sharedDemoArticles } from "../article-source";
import { websiteConfig } from "../config";
import { WebsiteEnvironmentContext, type SiteParts } from "../environment";
import styles from "./logoipsum/view.module.css";

const EmailPreview = dynamic(() =>
  import("@/components/editor/email-preview").then((module) => module.EmailPreview),
);

export function TemplatePreviewView({
  name,
  base,
  path,
  pages,
  parts,
  data,
  article,
}: {
  name: string;
  base: string;
  path: string;
  pages: { id: string; name: string; path: string }[];
  parts: SiteParts;
  data: Data;
  article?: ArticleDocument;
}) {
  const [showEmail, setShowEmail] = useState(false);
  const [notice, setNotice] = useState(false);
  const demoArticleHref = (post: Pick<ArticleDocument, "slug">) => `${base}/articles/${post.slug}`;
  return (
    <>
      {notice && (
        <div className={styles.notice} role="status">
          This page isn’t part of the template preview yet.
          <button
            type="button"
            aria-label="Dismiss preview notice"
            onClick={() => setNotice(false)}
          >
            ×
          </button>
        </div>
      )}
      <main aria-label={`${name} template preview`}>
        <WebsiteEnvironmentContext.Provider
          value={{
            articles: sharedDemoArticles,
            article,
            demoArticleHref,
            publicationId: DEMO_PUBLICATION_ID,
            publicationName: name,
            editing: false,
            pagePath: templatePreviewHref(base, path),
            pages,
            parts,
            resolveHref: (href) => templatePreviewHref(base, href),
            onNavigate: (href) => {
              if (href !== "#") return false;
              setNotice(true);
              return true;
            },
          }}
        >
          <WebsiteModalHost>
            <WebsiteRender config={websiteConfig} data={data} />
          </WebsiteModalHost>
        </WebsiteEnvironmentContext.Provider>
      </main>
      {article?.emailTemplate && (
        <div className={styles.emailAction}>
          <button type="button" onClick={() => setShowEmail(true)}>
            Preview email
          </button>
        </div>
      )}
      {showEmail && article?.emailTemplate && (
        <EmailPreview
          data={article.emailTemplate}
          article={article}
          onClose={() => setShowEmail(false)}
        />
      )}
    </>
  );
}
