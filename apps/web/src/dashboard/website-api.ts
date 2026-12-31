import { useCallback, useEffect, useState } from "react";
import type { Data } from "@puckeditor/core";
import { findWebsiteSampleContent } from "@/content/sample-content";
import { api, ApiError } from "@/lib/api";
import { can } from "./access";
import type { DashboardTemplate, Publication } from "./model";

export interface WebsitePageSummary {
  id: string;
  type: "HOME" | "PAGE" | string;
  path: string;
  title: string;
  version: number;
  position: number;
  seoTitle: string | null;
  seoDescription: string | null;
  updatedAt: string;
}
export interface WebsiteOverview {
  id: string;
  revision: number;
  template: { id: string; catalogKey: string | null; name: string; version: number | null } | null;
  published: { number: number; sourceRevision: number; publishedAt: string } | null;
  hasUnpublishedChanges: boolean;
  pages: WebsitePageSummary[];
  parts: { part: "header" | "footer" | "article-layout"; version: number; updatedAt: string }[];
}
/** The website as someone writing a post sees it: the frame around the post, and page links without content. */
export interface ArticleWebsite {
  id: string;
  published: boolean;
  template: { catalogKey: string | null; name: string; version: number | null } | null;
  pages: Pick<WebsitePageSummary, "id" | "type" | "path" | "title">[];
  parts: Record<"header" | "footer" | "article-layout", Data>;
}

/** Everyone who writes posts may read this; the rest of the website needs `website.edit`. */
export const getArticleWebsite = (publicationId: string) =>
  api<ArticleWebsite>("/publications/" + publicationId + "/website/article-preview");

export function applyWebsiteTemplate(publicationId: string, templateId: string, replace = false) {
  return api<WebsiteOverview>("/publications/" + publicationId + "/website/apply-template", {
    method: "POST",
    body: { templateId, replace },
  });
}

export function createBlankWebsite(publicationId: string) {
  return api<WebsiteOverview>("/publications/" + encodeURIComponent(publicationId) + "/website", {
    method: "POST",
  });
}

export interface SubscriberOnboardingSettings {
  enabled: boolean;
  page: (Pick<WebsitePageSummary, "id" | "path" | "title" | "version"> & {
    template: "split-image" | null;
  }) | null;
}

function subscriberOnboardingPath(publicationId: string) {
  return "/publications/" + encodeURIComponent(publicationId) + "/website/subscriber-onboarding";
}

export function getSubscriberOnboarding(publicationId: string) {
  return api<SubscriberOnboardingSettings>(subscriberOnboardingPath(publicationId));
}

export function setSubscriberOnboarding(publicationId: string, enabled: boolean) {
  return api<SubscriberOnboardingSettings>(subscriberOnboardingPath(publicationId), {
    method: "PUT",
    body: { enabled },
  });
}

export function applySubscriberOnboardingTemplate(publicationId: string, version: number) {
  return api<SubscriberOnboardingSettings>(subscriberOnboardingPath(publicationId) + "/template", {
    method: "PUT",
    body: { template: "split-image", version },
  });
}

export interface WebsitePart {
  part: string;
  version: number;
  data: unknown;
}

/** What the website's draft still holds of its template's sample content. */
export async function websiteSampleContent(publicationId: string, site: WebsiteOverview) {
  const load = async (path: string) =>
    (await api<{ data: Data }>("/publications/" + publicationId + "/website/" + path)).data;
  const [pages, header, footer, articleTemplate] = await Promise.all([
    Promise.all(site.pages.map(async ({ id, title }) => ({ id, name: title, data: await load("pages/" + id) }))),
    load("parts/header"),
    load("parts/footer"),
    load("parts/article-layout"),
  ]);
  return findWebsiteSampleContent({ pages, parts: { header, footer }, articleTemplate });
}
export interface CatalogTemplate {
  id: string;
  catalogKey: string | null;
  name: string;
  description: string | null;
  thumbnailUrl: string | null;
  updatedAt?: string;
}

type Load<T> =
  { state: "loading" } | { state: "ready"; value: T } | { state: "error"; message: string };

/**
 * The publication's website as the API has it. `value` is null when the
 * publication has no website yet (no template applied).
 */
export function useWebsiteOverview(publicationId: string) {
  const [load, setLoad] = useState<Load<WebsiteOverview | null>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api<WebsiteOverview>("/publications/" + publicationId + "/website")
      .then((value) => active && setLoad({ state: "ready", value }))
      .catch((err: ApiError) => {
        if (!active) return;
        if (err.code === "website_not_found") setLoad({ state: "ready", value: null });
        else setLoad({ state: "error", message: err.message });
      });
    return () => {
      active = false;
    };
  }, [publicationId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const set = useCallback(
    (value: WebsiteOverview | null) => setLoad({ state: "ready", value }),
    [],
  );
  return { load, reload, set };
}

/** Website designs in the catalog. */
export function useWebCatalog() {
  const [load, setLoad] = useState<Load<CatalogTemplate[]>>({ state: "loading" });
  useEffect(() => {
    let active = true;
    api<{ items: CatalogTemplate[] }>("/templates?kind=website")
      .then((r) => active && setLoad({ state: "ready", value: r.items }))
      .catch((err: ApiError) => active && setLoad({ state: "error", message: err.message }));
    return () => {
      active = false;
    };
  }, []);
  return load;
}

/** A catalog template in the dashboard's card shape, reusing the bundled preview when there is one. */
export function catalogCard(
  template: Pick<CatalogTemplate, "id" | "catalogKey" | "name" | "description"> & {
    thumbnailUrl?: string | null;
  },
  samples: DashboardTemplate[],
): DashboardTemplate {
  const sample = samples.find((t) => t.id === template.catalogKey);
  return {
    ...(sample ?? { kind: "Web", style: "cloud", publicationId: null, collection: "Editorial" }),
    id: template.id,
    name: template.name,
    description: template.description ?? sample?.description ?? "",
    preview:
      sample?.preview ??
      (template.thumbnailUrl
        ? { image: template.thumbnailUrl, href: template.thumbnailUrl }
        : undefined),
  } as DashboardTemplate;
}

/** Whether the signed-in person may change the website. */
export function canEditWebsite(publication: Publication) {
  return can(publication, "website.edit");
}

/** Catalog page keys ("cloudline-about") → page paths ("/about"), for showing where menu links go. */
export async function templatePagePaths(templateId: string): Promise<Record<string, string>> {
  const t = await api<{ website?: { pages: { key: string; path: string }[] } }>(
    "/templates/" + templateId,
  );
  return Object.fromEntries((t.website?.pages ?? []).map((p) => [p.key, p.path]));
}
