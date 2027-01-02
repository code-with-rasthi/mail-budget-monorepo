"use client";
import { useEffect, useSyncExternalStore } from "react";
import {
  createDefaultWorkspace,
  createTemplateWorkspace,
  upgradeWorkspace,
} from "./workspace-defaults";
import {
  createWebsiteCopiesRepository,
  saveWebsiteSwitch,
  type WebsiteCopySummary,
} from "./website-copies";
import { createWorkspaceRepository, LEGACY_KEY, type Workspace } from "./workspace-model";
import { restoreBrowserSignInModal } from "./sign-in-modal-model";
import { api, type ApiError } from "@/lib/api";
import { localDraftsHref, publicationEditorHref, publicationWebsiteHref, type PublicationEditorTarget } from "@/lib/editor-routes";
import type { WebsiteOverview } from "@/dashboard/website-api";
import { pageSeo } from "@/puck/website/page-seo";
import { applyOp, isSavedCopy, planSync, renamePageId, saveProblem, type SyncOp } from "./remote-sync";
import {
  loadRemoteWorkspace,
  remoteTarget,
  saveNewsletter,
  websiteUrl,
  type PageFull,
  type RemoteVersions,
} from "./remote-workspace";

/** Set when the editor works on a publication's website through the API. */
export type RemoteInfo = { publicationId: string };
type Snapshot = {
  workspace: Workspace | null;
  status: string;
  error?: string;
  recoveryRaw?: string;
  remote?: RemoteInfo;
  /** API mode only: why the website can't be opened. */
  blocked?: "loading" | "error" | "forbidden";
};
let snapshot: Snapshot | null = null;
let workspaceHref: string | undefined;
let switching = false;
let repository: ReturnType<typeof createWorkspaceRepository> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let dirty = false;
let recovery = false;
let savedCopies: WebsiteCopySummary[] = [];
const listeners = new Set<() => void>();
let remote: {
  publicationId: string;
  saved: Workspace;
  versions: RemoteVersions;
  running: Promise<void> | null;
  again: boolean;
  /** Changes sent without getting an answer, by page or part: the server may have them. */
  unanswered: Map<string, SyncOp[]>;
} | null = null;
function emit(next: Snapshot | null) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}
function workspaceAddress(target: PublicationEditorTarget | null) {
  return target ? publicationEditorHref(target.publicationId, target.pageId) : localDraftsHref;
}

function initialize(target = remoteTarget()) {
  if (snapshot) return snapshot;
  workspaceHref = workspaceAddress(target);
  if (target) {
    snapshot = {
      workspace: null,
      status: "Loading website…",
      remote: { publicationId: target.publicationId },
      blocked: "loading",
    };
    void openRemote(target);
    return snapshot;
  }
  try {
    try {
      savedCopies = createWebsiteCopiesRepository(window.localStorage).list();
    } catch {
      /* Archive errors are reported if a switch is requested. Never reset the active draft. */
    }
    repository = createWorkspaceRepository(window.localStorage);
    const loaded = repository.load();
    if (loaded.state === "invalid")
      return (snapshot = {
        workspace: null,
        status: "Saved draft needs recovery",
        recoveryRaw: loaded.raw,
      });
    if (loaded.workspace) {
      recovery = loaded.state === "recovered";
      const workspace = restoreBrowserSignInModal(upgradeWorkspace(loaded.workspace), window.localStorage);
      dirty = !recovery && workspace !== loaded.workspace;
      return (snapshot = {
        workspace,
        status: recovery
          ? "Backup restored — save to recover"
          : dirty
            ? "Saving updated layout…"
            : "Saved on this browser",
        recoveryRaw: loaded.raw,
      });
    }
    let legacy: unknown = (window as Window & { __budgetlyFixtureDrafts?: unknown })
      .__budgetlyFixtureDrafts;
    try {
      legacy ??= JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "null");
    } catch {
      /* Legacy draft is optional; never overwrite it. */
    }
    snapshot = { workspace: createDefaultWorkspace(legacy), status: "Preparing local draft…" };
    dirty = true;
    return snapshot;
  } catch {
    dirty = true;
    return (snapshot = {
      workspace: createDefaultWorkspace(
        (window as Window & { __budgetlyFixtureDrafts?: unknown }).__budgetlyFixtureDrafts,
      ),
      status: "Not saved",
      error: "Browser storage is unavailable. Download your draft before leaving this page.",
    });
  }
}
async function openRemote(target: PublicationEditorTarget) {
  const { publicationId, pageId } = target;
  const info = { publicationId };
  const loaded = await loadRemoteWorkspace(publicationId, pageId);
  if (loaded.state === "signed-out" || loaded.state === "missing") {
    // A late response from the previous URL must not redirect the next editor.
    if (workspaceAddress(remoteTarget()) !== workspaceAddress(target)) {
      workspaceHref = undefined;
      emit(null);
      return;
    }
    const here = window.location.pathname + window.location.search;
    window.location.replace(loaded.state === "signed-out"
      ? "/login?next=" + encodeURIComponent(here)
      : publicationWebsiteHref(publicationId));
    return;
  }
  if (loaded.state === "forbidden")
    return emit({ workspace: null, remote: info, blocked: "forbidden", status: "Not loaded" });
  if (loaded.state === "error")
    return emit({
      workspace: null,
      remote: info,
      blocked: "error",
      status: "Not loaded",
      error: loaded.message,
    });
  remote = {
    publicationId,
    saved: loaded.workspace,
    versions: loaded.versions,
    running: null,
    again: false,
    unanswered: new Map(),
  };
  const workspace = restoreBrowserSignInModal(loaded.workspace, window.localStorage, publicationId);
  dirty = workspace !== loaded.workspace;
  emit({ workspace, status: dirty ? "Saving…" : "All changes saved", remote: info });
  if (dirty) void syncRemote();
}

const opKey = (op: SyncOp) =>
  op.kind === "part" ? op.part : op.kind === "create" ? op.localId : op.kind === "order" ? op.kind : op.id;

/**
 * Sends one change, and returns the change the server now has. That is an earlier one when the
 * server had already saved it but its answer got lost; the next round sends what is still missing.
 */
async function saveOp(op: SyncOp): Promise<{ op: SyncOp; id?: string }> {
  const r = remote!;
  const key = opKey(op);
  const unanswered = r.unanswered.get(key) ?? [];
  const answered = <T>(result: T) => {
    r.unanswered.delete(key);
    return result;
  };
  try {
    if (op.kind === "create" && unanswered.length) {
      const found = await findCreatedPage(unanswered);
      if (found) return answered(found);
    }
    return answered({ op, id: await runOp(op) });
  } catch (err) {
    const { status, code, current } = err as ApiError;
    if (op.kind === "delete" && code === "page_not_found") {
      delete r.versions.pages[op.id];
      return answered({ op });
    }
    if (code === "version_conflict" && current) {
      const server = current as PageFull;
      const mine = [op, ...unanswered].find((sent) => isSavedCopy(r.saved, sent, server));
      if (mine?.kind === "update") r.versions.pages[mine.id] = server.version;
      if (mine?.kind === "part") r.versions.parts[mine.part] = server.version;
      if (mine) return answered({ op: mine });
    }
    if (!status || status >= 500) r.unanswered.set(key, [op, ...unanswered]);
    throw err;
  }
}

/** The page an earlier request created, when only its answer got lost. */
async function findCreatedPage(sent: SyncOp[]) {
  const r = remote!;
  const pages = websiteUrl(r.publicationId) + "/pages/";
  const overview = await api<WebsiteOverview>(websiteUrl(r.publicationId));
  for (const { id } of overview.pages.filter((page) => !(page.id in r.versions.pages))) {
    const page = await api<PageFull>(pages + id);
    const op = sent.find((item) => isSavedCopy(r.saved, item, page));
    if (!op) continue;
    r.versions.pages[id] = page.version;
    return { op, id };
  }
}

async function runOp(op: SyncOp): Promise<string | undefined> {
  const r = remote!;
  const base = websiteUrl(r.publicationId);
  switch (op.kind) {
    case "delete":
      await api(base + "/pages/" + op.id, { method: "DELETE" });
      delete r.versions.pages[op.id];
      return;
    case "update": {
      const page = await api<{ version: number }>(base + "/pages/" + op.id, {
        method: "PATCH",
        body: { version: r.versions.pages[op.id], ...op.changes },
      });
      r.versions.pages[op.id] = page.version;
      return;
    }
    case "create": {
      const { seoTitle, seoDescription } = pageSeo(op.data);
      const page = await api<{ id: string; version: number }>(base + "/pages", {
        method: "POST",
        body: { title: op.title, path: op.path, data: op.data, seoTitle: seoTitle || null, seoDescription: seoDescription || null },
      });
      r.versions.pages[page.id] = page.version;
      return page.id;
    }
    case "order":
      await api(base + "/pages/order", { method: "PUT", body: { pageIds: op.ids } });
      return;
    case "part": {
      const part = await api<{ version: number }>(base + "/parts/" + op.part, {
        method: "PUT",
        body: { version: r.versions.parts[op.part], data: op.data },
      });
      r.versions.parts[op.part] = part.version;
      return;
    }
  }
}

/** Sends the edits made since the last save. Only one save runs at a time; later edits follow it. */
function syncRemote(): Promise<void> {
  if (!remote) return Promise.resolve();
  if (remote.running) {
    remote.again = true;
    return remote.running;
  }
  const r = remote;
  // Install the pending promise before a sync with no changes can clear it.
  r.running = Promise.resolve().then(async () => {
    do {
      r.again = false;
      const current = snapshot?.workspace;
      if (!current) break;
      if (current.newsletter !== r.saved.newsletter) {
        try {
          saveNewsletter(r.publicationId, current.newsletter);
        } catch {
          /* The newsletter draft is best effort in this browser. */
        }
        r.saved = { ...r.saved, newsletter: current.newsletter };
      }
      const ops = planSync(r.saved, current);
      if (!ops.length) {
        dirty = false;
        emit({ ...snapshot!, status: "All changes saved", error: undefined });
        break;
      }
      emit({ ...snapshot!, status: "Saving…", error: undefined });
      const created: Record<string, string> = {};
      const failed: { op: SyncOp; code: string; message: string }[] = [];
      let stopped: string | undefined;
      for (const op of ops) {
        // The order lists every page, so it waits until the server has the same ones.
        if (op.kind === "order" && failed.some(({ op: { kind } }) => kind === "create" || kind === "delete")) continue;
        try {
          // New pages created earlier in this run already have their server ids.
          const done = await saveOp(
            op.kind === "order" ? { ...op, ids: op.ids.map((id) => created[id] ?? id) } : op,
          );
          if (op.kind === "create" && done.id) created[op.localId] = done.id;
          r.saved = applyOp(r.saved, done.op, done.id);
        } catch (err) {
          const { status, code, message } = err as ApiError;
          // No connection, signed out, or too many requests: the other changes would fail too.
          if (!status || status === 401 || status === 429) {
            stopped = message;
            break;
          }
          failed.push({ op, code, message });
        }
      }
      renameCreated(created);
      if (stopped || failed.length) {
        dirty = true;
        emit({
          ...snapshot!,
          status: "Not saved",
          error: stopped ?? saveProblem(failed, r.saved, snapshot!.workspace!),
        });
        continue;
      }
      dirty = r.again || planSync(r.saved, snapshot!.workspace!).length > 0;
      emit({ ...snapshot!, status: dirty ? "Saving…" : "All changes saved", error: undefined });
      if (dirty) r.again = true;
    } while (r.again);
    r.running = null;
  });
  return r.running;
}

/** Gives locally created pages the ids the server assigned, in both the live and saved copies. */
function renameCreated(created: Record<string, string>) {
  if (!remote || !snapshot?.workspace) return;
  let live = snapshot.workspace;
  for (const [from, to] of Object.entries(created)) {
    live = renamePageId(live, from, to);
    // The saved copy already has the new id; only its links need the same rename.
    remote.saved = renamePageId(remote.saved, from, to);
  }
  if (live !== snapshot.workspace) emit({ ...snapshot, workspace: live });
}

/** Save pending edits before presenting the exact revision to publish. */
export async function prepareRemotePublish(): Promise<WebsiteOverview> {
  if (!remote) throw new Error("Open your publication's website to publish.");
  if (timer) clearTimeout(timer);
  await syncRemote();
  if (snapshot?.error) throw new Error(snapshot.error);
  return api<WebsiteOverview>(websiteUrl(remote.publicationId));
}

export async function publishRemote(revision: number): Promise<void> {
  if (!remote) throw new Error("Open your publication's website to publish.");
  const base = websiteUrl(remote.publicationId);
  emit({ ...snapshot!, status: "Publishing…" });
  try {
    await api(base + "/publish", { method: "POST", body: { revision } });
    emit({ ...snapshot!, status: "Published", error: undefined });
  } catch (err) {
    emit({ ...snapshot!, status: "Not published", error: (err as ApiError).message });
    throw err;
  }
}

export function flushWorkspace() {
  if (timer) clearTimeout(timer);
  if (remote) {
    void syncRemote();
    return;
  }
  saveLocalNow();
}

/**
 * Saves pending changes, then loads `href` as a fresh page. The editors keep
 * their state per page load, so leaving API mode must not reuse it.
 */
export async function leaveEditor(href: string) {
  if (timer) clearTimeout(timer);
  if (remote) await syncRemote();
  else saveLocalNow();
  window.location.assign(href);
}

function saveLocalNow() {
  if (!dirty || !snapshot?.workspace) return;
  try {
    if (!repository) repository = createWorkspaceRepository(window.localStorage);
    repository.save(snapshot.workspace, recovery);
    dirty = false;
    recovery = false;
    emit({ workspace: snapshot.workspace, status: "Saved on this browser" });
  } catch (error) {
    emit({
      ...snapshot,
      status: "Not saved",
      error:
        error instanceof Error
          ? error.message
          : "Local storage is full or blocked. Download your draft before refreshing.",
    });
  }
}
export function changeWorkspace(update: (workspace: Workspace) => Workspace, immediate = false) {
  const current = initialize();
  if (!current.workspace) return;
  const workspace = update(current.workspace);
  if (workspace === current.workspace) return;
  dirty = true;
  emit({ ...current, workspace, status: "Saving…", error: undefined });
  if (timer) clearTimeout(timer);
  if (immediate) flushWorkspace();
  else timer = setTimeout(flushWorkspace, remote ? 800 : 350);
}
export function restartWorkspace() {
  recovery = true;
  dirty = true;
  emit({
    workspace: createDefaultWorkspace(),
    status: "Saving…",
    recoveryRaw: snapshot?.recoveryRaw,
  });
  flushWorkspace();
}
export function selectWebsiteCopy(
  selection: { templateId: string; name: string } | { copyId: string },
) {
  const state = initialize();
  if (!state.workspace) throw new Error("Recover the current draft before choosing a website.");
  flushWorkspace();
  if (dirty)
    throw new Error(snapshot?.error ?? "Save or download this draft before changing websites.");
  const copies = createWebsiteCopiesRepository(window.localStorage);
  const selected =
    "copyId" in selection
      ? upgradeWorkspace(copies.get(selection.copyId))
      : {
          ...createTemplateWorkspace(selection.templateId, state.workspace.newsletter),
          websiteName: selection.name.trim(),
        };
  const next = restoreBrowserSignInModal(selected, window.localStorage);
  const current = state.workspace.instanceId
    ? state.workspace
    : { ...state.workspace, instanceId: crypto.randomUUID() };
  if (next.instanceId === current.instanceId) return;
  // Saving is checked before changing the visible document. Quota/conflict errors
  // leave the current website active and its archived copy remains recoverable.
  if (!repository) {
    repository = createWorkspaceRepository(window.localStorage);
    repository.load();
  }
  savedCopies = saveWebsiteSwitch(window.localStorage, current, next, (workspace) =>
    repository!.save(workspace, recovery),
  );
  dirty = false;
  recovery = false;
  emit({ workspace: next, status: "Saved on this browser" });
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onHidden = () => {
    if (document.visibilityState === "hidden") flushWorkspace();
  };
  // Server saves can't finish while the page unloads, so ask before leaving with unsaved edits.
  const onLeave = (event: BeforeUnloadEvent) => {
    if (remote && (dirty || remote.running)) event.preventDefault();
  };
  const onRestore = (event: PageTransitionEvent) => {
    if (event.persisted && remoteTarget()) window.location.reload();
  };
  window.addEventListener("beforeunload", onLeave);
  window.addEventListener("pagehide", flushWorkspace);
  window.addEventListener("pageshow", onRestore);
  document.addEventListener("visibilitychange", onHidden);
  if (dirty) queueMicrotask(flushWorkspace);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("beforeunload", onLeave);
    window.removeEventListener("pagehide", flushWorkspace);
    window.removeEventListener("pageshow", onRestore);
    document.removeEventListener("visibilitychange", onHidden);
  };
}
async function reloadForWorkspace(address: string) {
  if (!workspaceHref || workspaceHref === address || switching) return;
  switching = true;
  try {
    if (timer) clearTimeout(timer);
    if (remote) await syncRemote();
    else saveLocalNow();
    const currentAddress = workspaceAddress(remoteTarget());
    if (workspaceHref !== currentAddress) {
      if (dirty) {
        // Keep the original editor available for retry or download if saving failed.
        window.history.replaceState(null, "", workspaceHref);
      } else window.location.reload();
    }
  } finally {
    switching = false;
  }
}

export function useWorkspace(target: PublicationEditorTarget | null = null) {
  const address = workspaceAddress(target);
  const value = useSyncExternalStore(
    subscribe,
    () => {
      if (workspaceHref) return workspaceHref === address ? snapshot : null;
      return workspaceAddress(remoteTarget()) === address ? initialize(target) : null;
    },
    () => null,
  );
  useEffect(() => { void reloadForWorkspace(address); }, [address]);
  return value ? { ...value, copies: savedCopies } : null;
}
export function downloadDraft(raw?: string) {
  const content =
    raw ??
    (snapshot?.workspace ? JSON.stringify(snapshot.workspace, null, 2) : snapshot?.recoveryRaw);
  if (!content) return;
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "publinn-workspace.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
