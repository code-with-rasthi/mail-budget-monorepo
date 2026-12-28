"use client";
import { Render } from "@puckeditor/core";
import { WebsiteModalHost } from "@/components/editor/sign-in-modal";
import { templatePreviewHref } from "@/lib/template-preview-path";
import { DEMO_PUBLICATION_ID, type DemoArticle } from "@/content/demo/articles";
import { journiaSampleBody } from "@/content/journia-newsletter";
import { sharedDemoArticles } from "../../article-source";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { journiaTemplate } from "./template";

const base = journiaTemplate.previewHref;
export function JourniaPreview({ pageId, article }: { pageId: string; article?: DemoArticle }) {
  const page = journiaTemplate.pages.find(({ id }) => id === pageId);
  const data = article ? journiaTemplate.articleTemplate : page?.data;
  if (!data) return null;
  return (
    <WebsiteEnvironmentContext.Provider
      value={{
        article: article && { ...article, body: journiaSampleBody },
        articles: sharedDemoArticles,
        demoArticles: sharedDemoArticles,
        demoArticleHref: (post) => base + "/articles/" + post.slug,
        publicationId: DEMO_PUBLICATION_ID,
        publicationName: "Journia",
        editing: false,
        pages: journiaTemplate.pages.map(({ id, name, path }) => ({
          id,
          name,
          path: templatePreviewHref(base, path),
        })),
        pagePath: article
          ? base + "/articles/" + article.slug
          : page && templatePreviewHref(base, page.path),
        resolveHref: (href) => templatePreviewHref(base, href),
        parts: journiaTemplate.parts,
      }}
    >
      <main aria-label="Journia template preview">
        <WebsiteModalHost>
          <Render config={websiteConfig} data={data} />
        </WebsiteModalHost>
      </main>
    </WebsiteEnvironmentContext.Provider>
  );
}
