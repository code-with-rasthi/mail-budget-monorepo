"use client";
import { createContext, useContext } from "react";
import type { Data } from "@puckeditor/core";
import type { Article } from "./queries";
import { demoArticles } from "./templates/cloudline/data";
import type { ArticleDocument, AuthorProfile } from "../../content/model";
export type SiteParts = { header: Data; footer: Data };
export type WebsiteEnvironment = {
  articles: Article[];
  article?: ArticleDocument;
  authorProfiles?: AuthorProfile[];
  publicationName?: string;
  publicationUrl?: string;
  articleHref?: (post: Article) => string;
  placeholderArticles?: Article[];
  publicationId: string;
  editing: boolean;
  pagePath?: string;
  parts?: SiteParts;
  renderingPart?: boolean;
  idPrefix?: string;
  onEditPart?: (part: "header" | "footer") => void;
  pages?: { id: string; name: string; path: string }[];
  onNavigate?: (href: string) => boolean;
  newTabHref?: (href: string) => string;
  beforeNewTab?: () => void;
};
export const WebsiteEnvironmentContext = createContext<WebsiteEnvironment>({
  articles: demoArticles,
  publicationId: "flywill",
  editing: false,
});
export const useWebsiteEnvironment = () => useContext(WebsiteEnvironmentContext);
