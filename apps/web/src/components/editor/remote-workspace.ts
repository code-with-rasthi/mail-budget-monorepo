"use client";
import type { Data } from "@puckeditor/core";
import { initialNewsletter } from "@/puck/newsletter/document";
import { websiteTemplates, DEFAULT_WEBSITE_TEMPLATE } from "@/puck/website/templates/registry";
import { getArticleWebsite } from "@/dashboard/website-api";
import { api, ApiError } from "@/lib/api";
import { publicationEditorTarget, type PublicationEditorTarget } from "@/lib/editor-routes";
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
  | { state: "forbidden" }
  | { state: "error"; message: string };

/** `/editor?publication=<id>&page=<id>` edits that publication's website through the API. */
export function remoteTarget(): PublicationEditorTarget | null {
  // The post editor loads the publication website separately, without opening it for editing.
  if (typeof window === "undefined" || window.location.pathname !== "/editor") return null;
  return publicationEditorTarget(new URLSearchParams(window.location.search));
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

function toWorkspace(
  publicationId: string,
  website: Pick<Overview, "id" | "template">,
  pages: Pick<PageFull, "id" | "type" | "path" | "title" | "data" | "seoTitle" | "seoDescription">[],
  parts: { header: Data; footer: Data; article: Data },
  pageId?: string,
): Workspace {
  const templateId = website.template ? website.template.catalogKey ?? DEFAULT_WEBSITE_TEMPLATE : "blank";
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
    templateVersion: website.template?.version ?? undefined,
    instanceId: website.id,
    websiteName: website.template?.name ?? "Website",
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
      header: rebindPageIds(parts.header, keys),
      footer: rebindPageIds(parts.footer, keys),
    },
    articleTemplate: rebindPageIds(parts.article, keys),
    newsletter: loadNewsletter(publicationId),
    activeView: start ? pageView(start.id) : "part:header",
  };
  if (!workspace.pages.length)
    workspace.pages = [{ id: "pending-home", name: "Home", path: "/", data: blankWebsitePage() }];
  return workspace;
}

function loadProblem(e: ApiError): RemoteLoad {
  if (e.status === 401) return { state: "signed-out" };
  if (e.status === 403) return { state: "forbidden" };
  if (e.code === "website_not_found") return { state: "missing" };
  return { state: "error", message: e.message || "The website couldn't be loaded." };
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
    const workspace = toWorkspace(
      publicationId,
      overview,
      pages,
      { header: header.data, footer: footer.data, article: article.data },
      pageId,
    );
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
    return loadProblem(err as ApiError);
  }
}

/**
 * The website around a post, for someone who writes posts but can't open the
 * website: the layout, header and footer, and pages by name only.
 */
export async function loadArticleWebsite(publicationId: string): Promise<RemoteLoad> {
  try {
    const { parts, pages, published, ...website } = await getArticleWebsite(publicationId);
    return {
      state: "ready",
      published,
      workspace: toWorkspace(
        publicationId,
        website,
        pages.map((page) => ({ ...page, data: blankWebsitePage() })),
        { header: parts.header, footer: parts.footer, article: parts["article-layout"] },
      ),
      // Nothing is saved back, so there are no versions to keep.
      versions: { pages: {}, parts: { header: 0, footer: 0, "article-layout": 0 } },
    };
  } catch (err) {
    return loadProblem(err as ApiError);
  }
}
