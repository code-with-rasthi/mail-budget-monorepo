"use client";
import { useEffect, useSyncExternalStore } from "react";
import { CONTENT_KEY, type ContentLibrary } from "./model";
import { createContentLibrary } from "./fixtures";
import { createContentRepository } from "./library";
import { upgradeContentBranding } from "../puck/website/templates/cloudline/branding";

type Snapshot = { library: ContentLibrary; error?: string; status: string; writable: boolean };
let snapshot: Snapshot | null = null;
let repository: ReturnType<typeof createContentRepository> | undefined;
const listeners = new Set<() => void>();
function initialize() {
  if (snapshot) return snapshot;
  try {
    repository = createContentRepository(window.localStorage);
    const library = repository.load() ?? createContentLibrary();
    return (snapshot = { library, status: "Saved on this browser", writable: true });
  } catch (error) {
    return (snapshot = {
      library: createContentLibrary(),
      status: "Articles could not be loaded",
      writable: false,
      error: error instanceof Error ? error.message : "Browser storage is unavailable.",
    });
  }
}
const emit = (next: Snapshot) => {
  snapshot = next;
  listeners.forEach((listener) => listener());
};
function subscribe(listener: () => void) {
  listeners.add(listener);
  const storageChanged = (event: StorageEvent) => {
    if (event.key !== null && event.key !== CONTENT_KEY) return;
    if (!snapshot || !snapshot.writable) return;
    emit({
      ...snapshot,
      writable: false,
      status: "Reload required",
      error:
        "Articles changed in another tab. Download your draft, then refresh to load the latest version.",
    });
  };
  window.addEventListener("storage", storageChanged);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", storageChanged);
  };
}
export function useContentLibrary() {
  const current = useSyncExternalStore(subscribe, initialize, () => null);
  useEffect(() => {
    if (!current?.writable) return;
    try {
      changeContent(upgradeContentBranding);
    } catch {
      /* The repository exposes storage recovery instructions. */
    }
  }, [current]);
  return current;
}
export function changeContent(update: (library: ContentLibrary) => ContentLibrary) {
  const current = initialize();
  if (!current.writable) throw new Error(current.error ?? "Article storage is unavailable.");
  const library = update(current.library);
  if (library === current.library) return;
  try {
    repository!.save(library);
    emit({ library, status: "Saved on this browser", writable: true });
  } catch (error) {
    emit({
      ...current,
      library,
      status: "Not saved",
      writable: false,
      error:
        error instanceof Error
          ? error.message
          : "Articles could not be saved. Download your draft before leaving.",
    });
    throw error;
  }
}
