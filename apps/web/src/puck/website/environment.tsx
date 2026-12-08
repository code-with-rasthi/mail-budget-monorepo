"use client";
import { createContext, useContext } from "react";
import type { Data } from "@puckeditor/core";
import type { Article } from "./queries";
import { demoArticles } from "./templates/flywill/data";
export type SiteParts = { header: Data; footer: Data };
export type WebsiteEnvironment = {
  articles: Article[];
  publicationId: string;
  editing: boolean;
  parts?: SiteParts;
  renderingPart?: boolean;
  idPrefix?: string;
  onEditPart?: (part: "header" | "footer") => void;
  pages?: { id: string; name: string; path: string }[];
  onNavigate?: (href: string) => boolean;
};
export const WebsiteEnvironmentContext = createContext<WebsiteEnvironment>({
  articles: demoArticles,
  publicationId: "flywill",
  editing: false,
});
export const useWebsiteEnvironment = () => useContext(WebsiteEnvironmentContext);
