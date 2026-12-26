"use client";
import { useState } from "react";
import { Render } from "@puckeditor/core";
import { WebsiteModalHost } from "@/components/editor/sign-in-modal";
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
  cloudlineHero,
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
  home: preparePreviewDocument({
    ...cloudlineWebsite,
    root: {
      ...cloudlineWebsite.root,
      // Continue the hero color behind the floating header.
      props: { ...cloudlineWebsite.root.props, background: cloudlineHero.props.style.background },
    },
  }),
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
          <WebsiteModalHost>
            <Render config={websiteConfig} data={documents[page]} />
          </WebsiteModalHost>
        </main>
      </WebsiteEnvironmentContext.Provider>
    </>
  );
}
