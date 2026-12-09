"use client";
import { useSyncExternalStore } from "react";
import { createDefaultWorkspace, upgradeCloudlineWorkspace } from "./workspace-defaults";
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
const listeners = new Set<() => void>();
function emit(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}
function initialize() {
  if (snapshot) return snapshot;
  try {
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
      const workspace = upgradeCloudlineWorkspace(loaded.workspace);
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
  return useSyncExternalStore(subscribe, initialize, () => null);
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
