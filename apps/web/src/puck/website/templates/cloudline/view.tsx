"use client";
import { useState } from "react";
import Link from "next/link";
import { Render } from "@puckeditor/core";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { demoArticles } from "./data";
import { placeholderArticles } from "../../placeholder-articles";
import {
  cloudlineWebsite,
  cloudlineArchive,
  cloudlineHeader,
  cloudlineFooter,
  cloudlineAbout,
} from "./document";
import {
  cloudlinePreviewPages,
  preparePreviewDocument,
  type CloudlinePreviewPage,
} from "./navigation";
import styles from "./view.module.css";
import { cloudlineArticle } from "./article";
import { cloudlinePreviewLibrary } from "../../../../content/fixtures";
import { findArticle } from "../../../../content/library";
import { cloudlineServices } from "./services";
import { cloudlineAdvertise, cloudlineSponsor } from "./advertise";

const documents = {
  advertise: preparePreviewDocument(cloudlineAdvertise),
  sponsor: preparePreviewDocument(cloudlineSponsor),
  services: preparePreviewDocument(cloudlineServices),
  about: preparePreviewDocument(cloudlineAbout),
  home: preparePreviewDocument(cloudlineWebsite),
  newsletter: preparePreviewDocument(cloudlineArchive),
  article: preparePreviewDocument(cloudlineArticle),
};
const parts = {
  header: preparePreviewDocument(cloudlineHeader),
  footer: preparePreviewDocument(cloudlineFooter),
};
export function CloudlineView({
  page = "home",
  articleSlug = "dummy-article-1",
}: {
  page?: CloudlinePreviewPage;
  articleSlug?: string;
}) {
  const [notice, setNotice] = useState(false);
  const current = cloudlinePreviewPages.find((item) => item.id === page)!;
  return (
    <>
      {page !== "sponsor" && (
        <header className={styles.toolbar}>
          <div className={styles.title}>
            <Link href="/">← Budgetly</Link>
            <strong>Cloudline template preview</strong>
            <span>Default design</span>
          </div>
          <nav aria-label="Cloudline preview pages">
            {cloudlinePreviewPages.map((item) => (
              <Link
                key={item.id}
                href={item.path}
                aria-current={item.id === page ? "page" : undefined}
              >
                {item.name}
              </Link>
            ))}
            <Link href="/editor">Open editor ↗</Link>
          </nav>
        </header>
      )}
      {notice && (
        <div className={styles.notice} role="status">
          This page hasn’t been added to the template preview yet.
          <button
            type="button"
            onClick={() => setNotice(false)}
            aria-label="Dismiss preview notice"
          >
            ×
          </button>
        </div>
      )}
      <WebsiteEnvironmentContext.Provider
        value={{
          articles: demoArticles,
          placeholderArticles,
          article: page === "article" ? findArticle(cloudlinePreviewLibrary, articleSlug) : undefined,
          authorProfiles: cloudlinePreviewLibrary.authors,
          articleHref: (post) => `/templates/cloudline/articles/${post.id}`,
          publicationId: "flywill",
          editing: false,
          pagePath:
            page === "article" ? `/templates/cloudline/articles/${articleSlug}` : current.path,
          pages: [...cloudlinePreviewPages],
          parts,
          onNavigate: (href) => {
            if (href !== "#") return false;
            setNotice(true);
            return true;
          },
        }}
      >
        <main aria-label="Cloudline default template preview" key={page}>
          <Render config={websiteConfig} data={documents[page]} />
        </main>
      </WebsiteEnvironmentContext.Provider>
    </>
  );
}
