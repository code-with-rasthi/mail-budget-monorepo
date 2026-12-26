"use client";

import { Render } from "@puckeditor/core";
import { WebsiteModalHost } from "@/components/editor/sign-in-modal";
import { templatePreviewHref } from "@/lib/template-preview-path";
import { DEMO_PUBLICATION_ID, type DemoArticle } from "@/content/demo/articles";
import { escapeContent } from "@/content/render";
import { defaultBodyStyle } from "@/content/model";
import { formaAssets } from "./assets";
import { sharedDemoArticles } from "../../article-source";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { formaTemplate } from "./template";

const base = formaTemplate.previewHref;
const pages = formaTemplate.pages.map(({ id, name, path }) => ({
  id,
  name,
  path: templatePreviewHref(base, path),
}));
const demoArticleHref = (article: DemoArticle) => `${base}/articles/${article.slug}`;

function articleWithPreviewImages(article: DemoArticle): DemoArticle {
  const images = [
    { src: article.image, alt: article.imageAlt },
    { src: formaAssets.magazine, alt: "An open magazine beside flowers" },
  ];
  let headingCount = 0;
  const content = article.body.content.flatMap<DemoArticle["body"]["content"][number]>((block) => {
    if (block.type === "BodyImage" || block.props.id === `${article.id}-intro`) return [];
    if (block.type !== "BodyHeading") return [block];
    const image = images[headingCount++];
    const heading =
      headingCount === 1
        ? { ...block, props: { ...block.props, html: escapeContent(article.subtitle) } }
        : block;
    if (!image) return [heading];
    return [
      heading,
      {
        type: "BodyImage" as const,
        props: {
          id: `${block.props.id}-photo`,
          name: image.alt,
          ...image,
          style: { ...defaultBodyStyle, padding: 0, radius: 3 },
        },
      },
    ];
  });
  return { ...article, body: { ...article.body, content } };
}

export function FormaPreview({ pageId, article }: { pageId: string; article?: DemoArticle }) {
  const page = formaTemplate.pages.find(({ id }) => pageId === id);
  const data = article ? formaTemplate.articleTemplate : page?.data;
  if (!data) return null;

  return (
    <main aria-label="Forma template preview">
      <WebsiteEnvironmentContext.Provider
        value={{
          article: article && articleWithPreviewImages(article),
          articles: sharedDemoArticles,
          demoArticles: sharedDemoArticles,
          demoArticleHref,
          publicationId: DEMO_PUBLICATION_ID,
          publicationName: formaTemplate.name,
          editing: false,
          pages,
          pagePath: article ? demoArticleHref(article) : page && templatePreviewHref(base, page.path),
          resolveHref: (href) => templatePreviewHref(base, href),
          parts: formaTemplate.parts,
        }}
      >
        <WebsiteModalHost>
          <Render config={websiteConfig} data={data} />
        </WebsiteModalHost>
      </WebsiteEnvironmentContext.Provider>
    </main>
  );
}
