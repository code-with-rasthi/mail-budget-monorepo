/**
 * Works out which API calls bring the server's website in line with the
 * editor. The editor updates documents immutably, so a document whose
 * reference changed since the last save is a document that was edited.
 */
import type { Data } from "@puckeditor/core";
import type { WebsitePage, Workspace } from "./workspace-model.ts";
import { pageSeo } from "../../puck/website/page-seo.ts";

type PageChanges = { title?: string; path?: string; data?: Data; seoTitle?: string | null; seoDescription?: string | null };

export type PartKey = "header" | "footer" | "article-layout";
export type SyncOp =
  | { kind: "delete"; id: string }
  | {
      kind: "update";
      id: string;
      changes: PageChanges;
    }
  | { kind: "create"; localId: string; title: string; path: string; data: Data }
  | { kind: "order"; ids: string[] }
  | { kind: "part"; part: PartKey; data: Data };

function partDoc(workspace: Workspace, part: PartKey): Data | undefined {
  return part === "article-layout" ? workspace.articleTemplate : workspace.parts[part];
}

/**
 * Deletes go first so freed URLs can be reused, then renames and edits,
 * then new pages, the page order, and the shared parts.
 */
export function planSync(saved: Workspace, current: Workspace): SyncOp[] {
  const ops: SyncOp[] = [];
  const savedPages = new Map(saved.pages.map((p) => [p.id, p]));
  const currentIds = new Set(current.pages.map((p) => p.id));
  for (const page of saved.pages)
    if (!currentIds.has(page.id)) ops.push({ kind: "delete", id: page.id });
  for (const page of current.pages) {
    const before = savedPages.get(page.id);
    if (!before) continue;
    const changes: PageChanges = {};
    if (page.name !== before.name) changes.title = page.name;
    if (page.path !== before.path) changes.path = page.path;
    if (page.data !== before.data) {
      changes.data = page.data;
      const oldSeo = pageSeo(before.data);
      const seo = pageSeo(page.data);
      if (oldSeo.seoTitle !== seo.seoTitle) changes.seoTitle = seo.seoTitle || null;
      if (oldSeo.seoDescription !== seo.seoDescription) changes.seoDescription = seo.seoDescription || null;
    }
    if (Object.keys(changes).length) ops.push({ kind: "update", id: page.id, changes });
  }
  for (const page of current.pages)
    if (!savedPages.has(page.id))
      ops.push({
        kind: "create",
        localId: page.id,
        title: page.name,
        path: page.path,
        data: page.data,
      });
  const savedOrder = saved.pages.map((p) => p.id).filter((id) => currentIds.has(id));
  const currentOrder = current.pages.map((p) => p.id);
  const created = ops.some((op) => op.kind === "create");
  const reordered = savedOrder.join() !== currentOrder.filter((id) => savedPages.has(id)).join();
  // New pages are added last on the server; send the order when they were placed elsewhere.
  const createdAtEnd = currentOrder.slice(savedOrder.length).every((id) => !savedPages.has(id));
  if (reordered || (created && !createdAtEnd)) ops.push({ kind: "order", ids: currentOrder });
  for (const part of ["header", "footer", "article-layout"] as const) {
    const doc = partDoc(current, part);
    if (doc && doc !== partDoc(saved, part)) ops.push({ kind: "part", part, data: doc });
  }
  return ops;
}

/** The saved copy after one operation succeeded (with the server's id for a created page). */
export function applyOp(saved: Workspace, op: SyncOp, createdId?: string): Workspace {
  switch (op.kind) {
    case "delete":
      return { ...saved, pages: saved.pages.filter((p) => p.id !== op.id) };
    case "update":
      return {
        ...saved,
        pages: saved.pages.map((p) =>
          p.id === op.id
            ? {
                ...p,
                ...(op.changes.title !== undefined ? { name: op.changes.title } : {}),
                ...(op.changes.path !== undefined ? { path: op.changes.path } : {}),
                ...(op.changes.data !== undefined ? { data: op.changes.data } : {}),
              }
            : p,
        ),
      };
    case "create": {
      const page: WebsitePage = {
        id: createdId ?? op.localId,
        name: op.title,
        path: op.path,
        data: op.data,
      };
      return { ...saved, pages: [...saved.pages, page] };
    }
    case "order": {
      const byId = new Map(saved.pages.map((p) => [p.id, p]));
      const ordered = op.ids.map((id) => byId.get(id)).filter((p): p is WebsitePage => !!p);
      const rest = saved.pages.filter((p) => !op.ids.includes(p.id));
      return { ...saved, pages: [...ordered, ...rest] };
    }
    case "part":
      return op.part === "article-layout"
        ? { ...saved, articleTemplate: op.data }
        : { ...saved, parts: { ...saved.parts, [op.part]: op.data } };
  }
}

/** Replaces `pageId` values (menu links to pages) according to `ids`; returns the same object when nothing matched. */
export function rebindPageIds<T>(value: T, ids: Record<string, string>): T {
  let changed = false;
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      const next = node.map(visit);
      return next.some((v, i) => v !== node[i]) ? next : node;
    }
    if (!node || typeof node !== "object") return node;
    let copy: Record<string, unknown> | null = null;
    for (const [key, child] of Object.entries(node)) {
      const next =
        key === "pageId" && typeof child === "string" && ids[child] ? ids[child] : visit(child);
      if (next !== child) {
        copy ??= { ...(node as Record<string, unknown>) };
        copy[key] = next;
      }
    }
    if (copy) changed = true;
    return copy ?? node;
  };
  const result = visit(value) as T;
  return changed ? result : value;
}

/** A page created locally got its server id: rename it everywhere in the workspace. */
export function renamePageId(workspace: Workspace, from: string, to: string): Workspace {
  const ids = { [from]: to };
  return {
    ...workspace,
    pages: workspace.pages.map((p) => ({
      ...p,
      id: p.id === from ? to : p.id,
      data: rebindPageIds(p.data, ids),
    })),
    parts: {
      header: rebindPageIds(workspace.parts.header, ids),
      footer: rebindPageIds(workspace.parts.footer, ids),
    },
    articleTemplate: workspace.articleTemplate
      ? rebindPageIds(workspace.articleTemplate, ids)
      : undefined,
    activeView: workspace.activeView === "page:" + from ? "page:" + to : workspace.activeView,
  };
}
