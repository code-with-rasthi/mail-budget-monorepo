/**
 * Works out which API calls bring the server's website in line with the
 * editor. The editor updates documents immutably, so a document whose
 * reference changed since the last save is a document that was edited.
 */
import type { Data } from "@puckeditor/core";
import type { PageFull } from "./remote-workspace.ts";
import type { WebsitePage, Workspace } from "./workspace-model.ts";
import { pageSeo } from "../../puck/website/page-seo.ts";
import { same } from "../../content/remote-post.ts";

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
 * then new pages, the shared parts, and the page order, which needs the new pages.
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
  for (const part of ["header", "footer", "article-layout"] as const) {
    const doc = partDoc(current, part);
    if (doc && doc !== partDoc(saved, part)) ops.push({ kind: "part", part, data: doc });
  }
  if (reordered || (created && !createdAtEnd)) ops.push({ kind: "order", ids: currentOrder });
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

/** The page's document as the editor keeps it: with its SEO text, and `keys` from its template replaced by page ids. */
export function editorPageData(page: Pick<PageFull, "data" | "seoTitle" | "seoDescription">, keys: Record<string, string>): Data {
  const data = rebindPageIds(page.data, keys);
  return {
    ...data,
    root: {
      ...data.root,
      props: { ...data.root.props, seoTitle: page.seoTitle ?? "", seoDescription: page.seoDescription ?? "" },
    },
  } as Data;
}

/** Whether the server's copy is exactly what `op` leaves there, so nobody else changed it. */
export function isSavedCopy(saved: Workspace, op: SyncOp, server: PageFull | { data: Data }): boolean {
  if (op.kind === "part") return same(server.data, op.data);
  if (!("title" in server)) return false;
  if (op.kind === "create") return server.title === op.title.trim() && server.path === op.path && same(server.data, op.data);
  if (op.kind !== "update") return false;
  const page = applyOp(saved, op).pages.find((p) => p.id === op.id);
  if (!page || server.title !== page.name.trim() || server.path !== page.path) return false;
  if (op.changes.data) return same(server.data, op.changes.data);
  const keys = Object.fromEntries(saved.pages.flatMap((p) => (p.templatePageId ? [[p.templatePageId, p.id]] : [])));
  return same(editorPageData(server, keys), page.data);
}

const PART_NAMES: Record<PartKey, string> = { header: "The header", footer: "The footer", "article-layout": "The article layout" };

/** Says which page or part wasn't saved, and why. */
export function saveProblem(failed: { op: SyncOp; code: string; message: string }[], saved: Workspace, current: Workspace) {
  const nameOf = (op: SyncOp) => {
    if (op.kind === "part") return PART_NAMES[op.part];
    if (op.kind === "order") return "The page order";
    const name = op.kind === "create" ? op.title : [...current.pages, ...saved.pages].find((p) => p.id === op.id)?.name;
    return name?.trim() ? `“${name.trim()}”` : "A page without a name";
  };
  const [first, ...rest] = failed;
  const name = nameOf(first.op);
  const problem = first.code === "version_conflict"
    ? `Someone else changed ${name.replace(/^(The|A) /, (word) => word.toLowerCase())} while you were editing. Reload the editor to get the latest version; your unsaved changes here will be lost.`
    : `${name} couldn’t be ${first.op.kind === "delete" ? "deleted" : "saved"}: ${first.message}`;
  if (!rest.length) return problem;
  return `${problem.replace(/[^.!?]$/, "$&.")} Also not saved: ${rest.map(({ op }) => nameOf(op).replace(/^(The|A) /, (word) => word.toLowerCase())).join(", ")}.`;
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
