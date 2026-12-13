"use client";
import { useSyncExternalStore } from "react";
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

type Snapshot = {
  workspace: Workspace | null;
  status: string;
  error?: string;
  recoveryRaw?: string;
};
let snapshot: Snapshot | null = null;
let repository: ReturnType<typeof createWorkspaceRepository> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let dirty = false;
let recovery = false;
let savedCopies: WebsiteCopySummary[] = [];
const listeners = new Set<() => void>();
function emit(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}
function initialize() {
  if (snapshot) return snapshot;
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
      const workspace = upgradeWorkspace(loaded.workspace);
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
export function flushWorkspace() {
  if (timer) clearTimeout(timer);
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
  else timer = setTimeout(flushWorkspace, 350);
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
  const next =
    "copyId" in selection
      ? upgradeWorkspace(copies.get(selection.copyId))
      : {
          ...createTemplateWorkspace(selection.templateId, state.workspace.newsletter),
          websiteName: selection.name.trim(),
        };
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
  window.addEventListener("pagehide", flushWorkspace);
  document.addEventListener("visibilitychange", onHidden);
  if (dirty) queueMicrotask(flushWorkspace);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("pagehide", flushWorkspace);
    document.removeEventListener("visibilitychange", onHidden);
  };
}
export function useWorkspace() {
  const value = useSyncExternalStore(subscribe, initialize, () => null);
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
  link.download = "budgetly-workspace.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
