"use client";
import { createContext, useContext, useMemo } from "react";
import type { Data } from "@puckeditor/core";
import type { PaywallPreview } from "./article-paywall";
import type { LivePaywallState } from "../../sites/live-paywall";
import type { ReaderAccount } from "../../sites/reader-account";
import type { AccountTier } from "../../components/editor/my-account-model";
import type { Article } from "./queries";
import type { DemoArticle } from "../../content/demo/articles";
import type { ArticleDocument, AuthorProfile } from "../../content/model";
import { readSiteAppearance } from "./site-appearance";
import { isSubscribeLink } from "./subscribe-link";
export type SiteParts = { header: Data; footer: Data };
export type WebsiteEnvironment = {
  articles: Article[];
  article?: ArticleDocument;
  paywallPreview?: PaywallPreview;
  /** Set on a published post this visitor may not read: `article` then holds only its opening. */
  paywall?: LivePaywallState;
  accountTier?: AccountTier;
  /** The real reader on a published website. The editor shows sample details instead. */
  account?: ReaderAccount;
  previewSignedOutAccount?: boolean;
  authorProfiles?: AuthorProfile[];
  publicationName?: string;
  publicationUrl?: string;
  articleHref?: (post: Article) => string;
  demoArticleHref?: (post: DemoArticle) => string;
  placeholderArticles?: Article[];
  demoArticles?: Article[];
  /** Sections set to sample articles show the publication's own posts instead. */
  ownPosts?: boolean;
  publicationId: string;
  editing: boolean;
  published?: boolean;
  publicationSlug?: string;
  onboardingFormBlockId?: string | null;
  /** The published page's forms: block id to form id. */
  forms?: Record<string, string>;
  resolveHref?: (href: string) => string;
  pagePath?: string;
  parts?: SiteParts;
  renderingPart?: "header" | "footer";
  idPrefix?: string;
  onEditPart?: (part: "header" | "footer") => void;
  pages?: { id: string; name: string; path: string; templatePageId?: string }[];
  onNavigate?: (href: string) => boolean;
  onOpenSignInModal?: () => void;
  newTabHref?: (href: string) => string;
  beforeNewTab?: () => void;
};
export const WebsiteEnvironmentContext = createContext<WebsiteEnvironment>({
  articles: [],
  publicationId: "publication",
  editing: false,
});
export const useWebsiteEnvironment = () => useContext(WebsiteEnvironmentContext);

/** Whether to leave a link out: in the header, readers who already pay aren't asked to subscribe. */
export function useHiddenLink() {
  const { accountTier, renderingPart } = useWebsiteEnvironment();
  const paying = renderingPart === "header" && accountTier === "paid";
  return (link: { label?: string; href?: string }) => paying && isSubscribeLink(link);
}

export function useSiteAppearance() {
  const { parts } = useWebsiteEnvironment();
  const header = parts?.header;
  return useMemo(() => readSiteAppearance(header), [header]);
}
