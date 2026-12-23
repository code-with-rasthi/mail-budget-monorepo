"use client";
import type { Data } from "@puckeditor/core";
import { initialNewsletter } from "@/puck/newsletter/document";
import { websiteTemplates, DEFAULT_WEBSITE_TEMPLATE } from "@/puck/website/templates/registry";
import { api, ApiError } from "@/lib/api";
import { isEditorId } from "@/lib/editor-routes";
import { rebindPageIds, type PartKey } from "./remote-sync";
import { blankWebsitePage } from "./workspace-defaults";
import { pageView, type Workspace } from "./workspace-model";

/** Server versions of each document, sent back with every save so concurrent edits aren't lost. */
export interface RemoteVersions {
  pages: Record<string, number>;
  parts: Record<PartKey, number>;
}
interface PageSummary {
  id: string;
  type: string;
  path: string;
  title: string;
  version: number;
  seoTitle?: string | null;
  seoDescription?: string | null;
}
interface Overview {
  id: string;
  revision: number;
  published: object | null;
  template: { catalogKey: string | null; name: string; version: number | null } | null;
  pages: PageSummary[];
}
interface PageFull extends PageSummary {
  data: Data;
}
interface Part {
  version: number;
  data: Data;
}

export type RemoteLoad =
  | { state: "ready"; workspace: Workspace; versions: RemoteVersions; published: boolean }
  | { state: "missing" }
  | { state: "signed-out" }
  | { state: "error"; message: string };

/** `/editor?publication=<id>&page=<id>` edits that publication's website through the API. */
export function remoteTarget(): { publicationId: string; pageId?: string } | null {
  // The post editor loads the publication website separately, without opening it for editing.
  if (typeof window === "undefined" || window.location.pathname !== "/editor") return null;
  const params = new URLSearchParams(window.location.search);
  const publicationId = params.get("publication");
  if (params.get("local") === "1" || !isEditorId(publicationId)) return null;
  const page = params.get("page");
  return { publicationId, pageId: isEditorId(page) ? page : undefined };
}

export const websiteUrl = (publicationId: string) => "/publications/" + publicationId + "/website";

// The newsletter view isn't stored by the API yet, so it stays in this browser per publication.
const newsletterKey = (publicationId: string) => "budgetly:newsletter:" + publicationId;
export function loadNewsletter(publicationId: string): Data {
  try {
    const raw = window.localStorage.getItem(newsletterKey(publicationId));
    if (raw) return JSON.parse(raw) as Data;
  } catch {
    /* Fall back to the starter newsletter. */
  }
  return structuredClone(initialNewsletter) as Data;
}
export function saveNewsletter(publicationId: string, data: Data) {
  window.localStorage.setItem(newsletterKey(publicationId), JSON.stringify(data));
}

export async function loadRemoteWorkspace(
  publicationId: string,
  pageId?: string,
): Promise<RemoteLoad> {
  const base = websiteUrl(publicationId);
  try {
    const overview = await api<Overview>(base);
    const [pages, header, footer, article] = await Promise.all([
      Promise.all(overview.pages.map((p) => api<PageFull>(base + "/pages/" + p.id))),
      api<Part>(base + "/parts/header"),
      api<Part>(base + "/parts/footer"),
      api<Part>(base + "/parts/article-layout"),
    ]);
    const templateId = overview.template ? overview.template.catalogKey ?? DEFAULT_WEBSITE_TEMPLATE : "blank";
    const design = websiteTemplates.get(templateId);
    // Template page keys (in menu links) → this website's page ids, matched by URL.
    const keys: Record<string, string> = {};
    const templatePageIds: Record<string, string> = {};
    for (const source of design?.pages ?? []) {
      const page = pages.find((p) => p.path === source.path);
      if (page) {
        keys[source.id] = page.id;
        templatePageIds[page.id] = source.id;
      }
    }
    const home = pages.find((p) => p.type === "HOME") ?? pages.find((p) => p.path === "/");
    const start = pages.find((p) => p.id === pageId) ?? home ?? pages[0];
    const workspace: Workspace = {
      schemaVersion: 1,
      templateId,
      templateVersion: overview.template?.version ?? undefined,
      instanceId: overview.id,
      websiteName: overview.template?.name ?? "Website",
      ...design?.workspaceDefaults,
      pages: pages.map((p) => {
        const data = rebindPageIds(p.data, keys);
        return {
          id: p.id, name: p.title, path: p.path, templatePageId: templatePageIds[p.id],
          data: {
            ...data,
            root: {
              ...data.root,
              props: { ...data.root.props, seoTitle: p.seoTitle ?? "", seoDescription: p.seoDescription ?? "" },
            },
          },
        };
      }),
      parts: {
        header: rebindPageIds(header.data, keys),
        footer: rebindPageIds(footer.data, keys),
      },
      articleTemplate: rebindPageIds(article.data, keys),
      newsletter: loadNewsletter(publicationId),
      activeView: start ? pageView(start.id) : "part:header",
    };
    if (!workspace.pages.length)
      workspace.pages = [{ id: "pending-home", name: "Home", path: "/", data: blankWebsitePage() }];
    return {
      state: "ready",
      published: !!overview.published,
      workspace,
      versions: {
        pages: Object.fromEntries(pages.map((p) => [p.id, p.version])),
        parts: {
          header: header.version,
          footer: footer.version,
          "article-layout": article.version,
        },
      },
    };
  } catch (err) {
    const e = err as ApiError;
    if (e.status === 401) return { state: "signed-out" };
    if (e.code === "website_not_found") return { state: "missing" };
    return { state: "error", message: e.message || "The website couldn't be loaded." };
  }
}
