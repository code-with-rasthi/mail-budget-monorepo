"use client";
import { useEffect, useSyncExternalStore } from "react";
import { api, type ApiError } from "@/lib/api";
import type { ApiPublication } from "@/lib/publication";
import {
  CONTENT_KEY,
  type ArticleDocument,
  type AuthorProfile,
  type ContentLibrary,
} from "./model";
import { createContentLibrary } from "./fixtures";
import { createContentRepository } from "./library";
import { upgradeContentBranding } from "../puck/website/templates/cloudline/branding";
import {
  postChanges,
  remotePostTarget,
  toArticle,
  toAuthorProfile,
  type ApiAuthor,
  type ApiFullPost,
} from "./remote-post";

/** Set when the editor works on a post from the API (`/content?publication=…&post=…`). */
export type RemotePost = {
  publicationId: string;
  postId: string;
  /** Editors and above publish; writers send posts for review. */
  canPublish: boolean;
  live: boolean;
  /** Live, but the draft has edits that aren't published yet. */
  changesNotLive: boolean;
  inReview: boolean;
};
type Snapshot = {
  library: ContentLibrary;
  error?: string;
  status: string;
  writable: boolean;
  remote?: RemotePost;
  /** API mode only: the post isn't ready to edit. */
  blocked?: "loading" | "missing" | "error";
};
let snapshot: Snapshot | null = null;
let repository: ReturnType<typeof createContentRepository> | undefined;
const listeners = new Set<() => void>();

// API mode: the draft as last saved, and the version the next save is based on.
let remote: {
  publicationId: string;
  postId: string;
  saved: ArticleDocument | null;
  version: number;
  /** Author profile ids that exist in the API. */
  known: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
  running: Promise<void> | null;
  again: boolean;
} | null = null;
const SAVE_DELAY = 800;
const postUrl = () => "/publications/" + remote!.publicationId + "/posts/" + remote!.postId;

function initialize() {
  if (snapshot) return snapshot;
  const target = remotePostTarget(window.location.search);
  if (target) {
    remote = { ...target, saved: null, version: 0, known: new Set(), running: null, again: false };
    window.addEventListener("beforeunload", (event) => {
      if (remote?.timer || remote?.running) event.preventDefault();
    });
    void openRemote();
    return (snapshot = {
      library: createContentLibrary(),
      status: "Loading post…",
      writable: false,
      blocked: "loading",
    });
  }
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
    if (remote || (event.key !== null && event.key !== CONTENT_KEY)) return;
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
    if (!current?.writable || remote) return;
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
  if (remote) {
    // Newsletter templates aren't stored by the API yet, so they stay in this browser.
    if (library.templates !== current.library.templates) saveLocalTemplates(library);
    const dirty = library.records[0]?.draft !== current.library.records[0]?.draft;
    emit({ ...current, library, status: dirty ? "Saving…" : current.status });
    if (dirty) {
      clearTimeout(remote.timer);
      remote.timer = setTimeout(() => void syncPost(), SAVE_DELAY);
    }
    return;
  }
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

function localRepository() {
  repository ??= createContentRepository(window.localStorage);
  return repository;
}
function loadLocal(): ContentLibrary {
  try {
    return localRepository().load() ?? createContentLibrary();
  } catch {
    return createContentLibrary();
  }
}
function saveLocalTemplates(library: ContentLibrary) {
  try {
    localRepository().save({ ...loadLocal(), templates: library.templates });
  } catch {
    /* Templates are a convenience here; the post itself saves to the API. */
  }
}

const remoteInfo = (post: ApiFullPost, canPublish: boolean): RemotePost => ({
  publicationId: remote!.publicationId,
  postId: remote!.postId,
  canPublish,
  live: post.status === "PUBLISHED",
  changesNotLive:
    post.status === "PUBLISHED" &&
    !!post.published &&
    post.published.sourceVersion !== post.version,
  inReview: !!post.reviewRequestedAt && post.status !== "PUBLISHED",
});

async function openRemote() {
  const { publicationId } = remote!;
  try {
    const [post, authors, publication] = await Promise.all([
      api<ApiFullPost>(postUrl()),
      api<{ items: ApiAuthor[] }>("/publications/" + publicationId + "/authors"),
      api<ApiPublication>("/publications/" + publicationId),
    ]);
    const article = toArticle(post);
    const profiles = new Map<string, AuthorProfile>();
    for (const a of [...post.authors, ...authors.items.filter((a) => a.assignable !== false)])
      profiles.set(a.id, toAuthorProfile(a));
    remote!.known = new Set([...authors.items.map((a) => a.id), ...post.authorIds]);
    remote!.saved = article;
    remote!.version = post.version;
    emit({
      library: {
        ...loadLocal(),
        authors: [...profiles.values()],
        records: [
          {
            id: post.id,
            draft: article,
            ...(post.published ? { published: article } : {}),
            placeholder: false,
          },
        ],
        activeNewsletter: "post:" + post.id,
      },
      status: "All changes saved",
      writable: true,
      remote: remoteInfo(post, publication.permissions.includes("posts.publish")),
    });
  } catch (err) {
    const e = err as ApiError;
    if (e.status === 401) {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load: the editors keep their state per page load
      window.location.href =
        "/login?next=" + encodeURIComponent(window.location.pathname + window.location.search);
      return;
    }
    emit({
      ...snapshot!,
      blocked: e.status === 404 || e.status === 403 ? "missing" : "error",
      error: e.message,
    });
  }
}

/** Sends the draft's changes to the API; one save at a time, repeating while edits arrive. */
function syncPost(): Promise<void> {
  if (!remote) return Promise.resolve();
  clearTimeout(remote.timer);
  remote.timer = undefined;
  if (remote.running) {
    remote.again = true;
    return remote.running;
  }
  const r = remote;
  r.running = (async () => {
    do {
      r.again = false;
      const draft = snapshot!.library.records[0].draft;
      const changes = postChanges(r.saved!, draft, r.known);
      if (!Object.keys(changes).length) {
        emit({ ...snapshot!, status: "All changes saved", error: undefined });
        continue;
      }
      try {
        const post = await api<ApiFullPost>(postUrl(), {
          method: "PATCH",
          body: { version: r.version, ...changes },
        });
        r.version = post.version;
        r.saved = draft;
        emit({
          ...snapshot!,
          status: r.again || r.timer ? "Saving…" : "All changes saved",
          error: undefined,
          remote: remoteInfo(post, snapshot!.remote!.canPublish),
        });
      } catch (err) {
        const e = err as ApiError;
        const conflict = e.code === "version_conflict";
        emit({
          ...snapshot!,
          status: "Not saved",
          writable: !conflict,
          error: conflict
            ? "Someone else saved this post while you were editing. Reload the editor to get the latest version; your unsaved changes here will be lost."
            : (e.fieldErrors[0]?.message ?? e.message),
        });
        return;
      }
    } while (r.again);
  })().finally(() => {
    r.running = null;
  });
  return r.running;
}

/** Saves any pending edits now, e.g. before leaving the editor. */
export function flushRemotePost() {
  return syncPost();
}

/** Publishes the saved draft, or sends it for review when the person can't publish. */
export async function publishRemotePost(): Promise<"published" | "review"> {
  await syncPost();
  if (snapshot!.error) throw new Error(snapshot!.error);
  const canPublish = snapshot!.remote!.canPublish;
  const post = await api<ApiFullPost>(postUrl() + (canPublish ? "/publish" : "/request-review"), {
    method: "POST",
    body: canPublish ? { version: remote!.version } : undefined,
  });
  remote!.version = post.version;
  const library = snapshot!.library;
  const record = library.records[0];
  emit({
    ...snapshot!,
    library: canPublish
      ? { ...library, records: [{ ...record, published: record.draft }] }
      : library,
    status: canPublish ? "Published" : "Sent for review",
    remote: remoteInfo(post, canPublish),
  });
  return canPublish ? "published" : "review";
}

/** Creates a new API post from a newsletter design and returns its id. */
export async function createRemotePost(design: { body: unknown; email: unknown }) {
  const post = await api<ApiFullPost>("/publications/" + remote!.publicationId + "/posts", {
    method: "POST",
    body: { title: "Untitled post", body: design.body, emailLayout: design.email },
  });
  return post.id;
}

/** Saves an author profile to the API and makes it available in the picker. */
export async function saveRemoteAuthor(profile: AuthorProfile) {
  const r = remote!;
  const isNew = !r.known.has(profile.id);
  const saved = await api<ApiAuthor>(
    "/publications/" + r.publicationId + "/authors" + (isNew ? "" : "/" + profile.id),
    {
      method: isNew ? "POST" : "PATCH",
      body: { displayName: profile.displayName, bio: profile.bio || null },
    },
  );
  r.known.add(saved.id);
  changeContent((library) => ({
    ...library,
    authors: [
      ...(library.authors ?? []).filter((a) => a.id !== profile.id && a.id !== saved.id),
      toAuthorProfile(saved),
    ],
  }));
}
