"use client";

import { Suspense } from "react";
import { Render } from "@puckeditor/core";
import type { ArticleDocument } from "@/content/model";
import type { Article } from "@/puck/website/queries";
import { WebArticleBody } from "@/content/web-body";
import { publicationHref, publicationSitePath } from "@/lib/public-site-path";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext } from "@/puck/website/environment";
import type { PublishedPage, PublishedPost } from "./public-site-model";
import styles from "./public-site.module.css";

const emptyPart = { root: { props: {} }, content: [] };

export function PublicSite({ site, path }: { site: PublishedPage; path: string }) {
  const { publication, content, parts } = site;
  const base = publicationSitePath(publication.slug);
  const siteHasLogin = site.pages.some(({ path }) => path === "/login");
  const resolveHref = (href: string) =>
    href === "/login" && !siteHasLogin ? href : publicationHref(base, href);
  const postToArticle = (post: PublishedPost) => ({
    ...post,
    publicationId: publication.id,
    href: base + "/articles/" + encodeURIComponent(post.slug),
    readingMinutes: post.readingMinutes ?? 1,
    status: "published" as const,
  });
  const article: ArticleDocument | undefined = content.kind === "article" ? {
    ...postToArticle(content.article),
    authors: content.article.authors.map((author) => ({ ...author, publicationId: publication.id })),
    emailSubject: "",
    emailPreheader: "",
    body: content.article.body,
  } : undefined;
  const pages = site.pages.map(({ id, title, path: pagePath }) => ({
    id,
    name: title,
    path: pagePath,
    templatePageId: pagePath === "/" ? "home" : pagePath === "/newsletter" ? "newsletter" : undefined,
  }));
  const data = content.kind === "page" ? content.page.data : content.data;

  const environment = {
    articles: site.posts.map(postToArticle),
    article,
    publicationId: publication.id,
    publicationName: publication.name,
    articleHref: (post: Article) => post.href,
    resolveHref,
    editing: false,
    published: true,
    publicationSlug: publication.slug,
    pagePath: path,
    pages,
    parts: { header: parts.header ?? emptyPart, footer: parts.footer ?? emptyPart },
  };

  return (
    <main className={styles.site}>
      <WebsiteEnvironmentContext.Provider value={environment}>
        <Suspense fallback={<p className={styles.loading}>Loading page…</p>}>
          {data?.content.length ? (
            <Render config={websiteConfig} data={data} />
          ) : article ? (
            <WebsiteEnvironmentContext.Provider value={{ ...environment, renderingPart: true }}>
              {parts.header && <Render config={websiteConfig} data={parts.header} />}
              <article className={styles.article}>
                <h1>{article.title}</h1>
                {article.excerpt && <p>{article.excerpt}</p>}
                <WebArticleBody data={article.body} resolveHref={resolveHref} />
              </article>
              {parts.footer && <Render config={websiteConfig} data={parts.footer} />}
            </WebsiteEnvironmentContext.Provider>
          ) : data && <Render config={websiteConfig} data={data} />}
        </Suspense>
      </WebsiteEnvironmentContext.Provider>
    </main>
  );
}
