"use client";
import type { ReactNode } from "react";
import type { Data } from "@puckeditor/core";
import { WebsiteRender } from "@/puck/website/render";
import { websiteConfig } from "@/puck/website/config";
import { WebsiteEnvironmentContext } from "@/puck/website/environment";
import { WebsiteModalHost } from "@/components/editor/sign-in-modal";
import { accountPageConfig } from "@/components/editor/my-account-view";
import { MY_ACCOUNT_PATH } from "@/components/editor/my-account-model";
import type { Article } from "@/puck/website/queries";
import type { ArticleDocument } from "@/content/model";
import { POST_PLACEHOLDER } from "@/puck/website/placeholder-articles";
import { formsOnPage } from "@/lib/site-forms";
import type { LivePaywallState } from "./live-paywall";
import type { ReaderAccount } from "./reader-account";
import type { PublicPost, PublicSite } from "./site-api";

const accountConfig = accountPageConfig(websiteConfig);

const EMPTY: Data = { root: { props: {} }, content: [] };

const articleHref = (post: { slug: string }) => `/articles/${encodeURIComponent(post.slug)}`;

function toArticle(post: PublicPost, publicationId: string): Article {
  return {
    id: post.id,
    publicationId,
    title: post.title,
    excerpt: post.excerpt,
    image: post.coverUrl || POST_PLACEHOLDER,
    href: articleHref(post),
    publishedAt: post.publishedAt ?? "",
    author: post.authors.map((a) => a.displayName).join(", "),
    readingMinutes: post.readingMinutes ?? 3,
    category: post.categories[0]?.name ?? "",
    featured: post.featured,
    status: "published",
  };
}

function toArticleDocument(post: PublicPost, publicationId: string): ArticleDocument {
  return {
    ...toArticle(post, publicationId),
    slug: post.slug,
    excerpt: post.excerpt,
    emailSubject: "",
    emailPreheader: "",
    body: (post.body ?? EMPTY) as ArticleDocument["body"],
    authorIds: post.authors.map((a) => a.id),
    authors: post.authors.map((a) => ({
      id: a.id,
      publicationId,
      displayName: a.displayName,
      avatarUrl: "",
      bio: a.bio,
    })),
  };
}

/** What the website's blocks need to know about the site around them. */
export function SiteEnvironment({
  site,
  pagePath,
  article,
  paywall,
  reader,
  children,
}: {
  site: PublicSite;
  pagePath: string;
  article?: PublicPost;
  paywall?: LivePaywallState;
  /** Who is signed in here, or null. */
  reader: ReaderAccount | null;
  children: ReactNode;
}) {
  const publicationId = site.publication.id;
  const { pages, parts, onboarding } = site.website;
  const pageId = article ? undefined : pages.find(({ path }) => path === pagePath)?.id;
  const onboardingFormBlockId = onboarding && pageId === onboarding.pageId ? onboarding.formBlockId : null;
  return (
    <WebsiteEnvironmentContext.Provider
      value={{
        articles: site.posts.map((post) => toArticle(post, publicationId)),
        // Template sections made with sample articles list this publication's posts.
        ownPosts: true,
        ...(article ? { article: toArticleDocument(article, publicationId) } : {}),
        paywall,
        ...(reader ? { account: reader, accountTier: reader.tier === "PAID" ? "paid" : "free" } : {}),
        articleHref: (post) => post.href,
        publicationId,
        publicationName: site.publication.name,
        publicationUrl: `https://${site.host}`,
        editing: false,
        published: true,
        publicationSlug: site.publication.slug,
        onboardingFormBlockId,
        forms: article ? {} : formsOnPage(site.website, pagePath),
        pagePath,
        parts: { header: parts.header ?? EMPTY, footer: parts.footer ?? EMPTY },
        pages: pages.map((page) => ({ id: page.id, name: page.title, path: page.path })),
      }}
    >
      <WebsiteModalHost>{children}</WebsiteModalHost>
    </WebsiteEnvironmentContext.Provider>
  );
}

/**
 * One page of a published site, rendered with the same blocks as the editor.
 * Links are plain <a> tags to the site's own paths, so each click loads the
 * next page from the server.
 */
export function SiteView({
  data,
  ...props
}: {
  site: PublicSite;
  data: Data;
  pagePath: string;
  article?: PublicPost;
  paywall?: LivePaywallState;
  /** Who is signed in here, or null. */
  reader: ReaderAccount | null;
}) {
  return (
    <SiteEnvironment {...props}>
      <main aria-label={props.site.publication.name}>
        <WebsiteRender config={props.pagePath === MY_ACCOUNT_PATH ? accountConfig : websiteConfig} data={data} />
      </main>
    </SiteEnvironment>
  );
}
