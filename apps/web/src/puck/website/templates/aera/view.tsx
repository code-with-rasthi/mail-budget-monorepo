"use client";

import { Suspense } from "react";
import { Render } from "@puckeditor/core";
import { WebsiteModalHost } from "@/components/editor/sign-in-modal";
import { templatePreviewHref } from "@/lib/template-preview-path";
import { DEMO_PUBLICATION_ID, type DemoArticle } from "@/content/demo/articles";
import { sharedDemoArticles } from "../../article-source";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { aeraTemplate } from "./template";

const base = aeraTemplate.previewHref;
const pages = aeraTemplate.pages.map(({ id, name, path }) => ({
  id,
  name,
  path: templatePreviewHref(base, path),
}));

export function AeraView({ pageId, article }: { pageId: string; article?: DemoArticle }) {
  const page = aeraTemplate.pages.find(({ id }) => id === pageId);
  const data = article ? aeraTemplate.articleTemplate : page?.data;
  if (!data) return null;

  const demoArticleHref = (post: DemoArticle) => `${base}/articles/${post.slug}`;
  return (
    <main aria-label="Aera default template preview">
      <WebsiteEnvironmentContext.Provider
        value={{
          article,
          articles: sharedDemoArticles,
          demoArticles: sharedDemoArticles,
          demoArticleHref,
          publicationId: DEMO_PUBLICATION_ID,
          publicationName: aeraTemplate.name,
          editing: false,
          pages,
          pagePath: article
            ? demoArticleHref(article)
            : pages.find(({ id }) => id === pageId)?.path,
          resolveHref: (href) => templatePreviewHref(base, href),
          parts: aeraTemplate.parts,
        }}
      >
        <Suspense fallback={<p role="status">Loading Aera…</p>}>
          <WebsiteModalHost>
            <Render config={websiteConfig} data={data} />
          </WebsiteModalHost>
        </Suspense>
      </WebsiteEnvironmentContext.Provider>
    </main>
  );
}
