"use client";
import { useEffect, useSyncExternalStore } from "react";
import { api, type ApiError } from "@/lib/api";
import { sameCampaignAudience } from "@/dashboard/campaign-audience-model";
import { audienceChanges, campaignAudienceFor, type CampaignAudience } from "@/dashboard/posts-api";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { saveDemoAudience } from "@/dashboard/segment-demo";
import type { ApiPublication } from "@/lib/publication";
import {
  cancelEmailSend,
  getEmailSend,
  listEmailSends,
  rescheduleEmailSend,
  retryEmailSend,
  sendTestEmails,
} from "@/lib/email-sending";
import { toDeliveryStatus, type EmailSend, type PostEmail } from "@/lib/email-status";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import type { EmailDeliveryActions, EmailDispatch } from "./email-delivery";
import {
  CONTENT_KEY,
  type ArticleDocument,
  type AuthorProfile,
  type ContentLibrary,
  type NewsletterDesign,
  type PostCategory,
  type SavedNewsletterTemplate,
} from "./model";
import { articlePreviewRecord, localDraftLibrary } from "./fixtures";
import { createContentRepository, updateArticleDraft } from "./library";
import { MAX_POST_CATEGORIES, withPostCategory } from "./post-categories";
import { upgradeContentBranding } from "../puck/website/templates/cloudline/branding";
import {
  copyName,
  isSavedPost,
  isSavedTemplate,
  postChanges,
  postCopy,
  remotePostTarget,
  templateOps,
  toArticle,
  toAuthorProfile,
  toSavedTemplate,
  type ApiAuthor,
  type ApiFullPost,
  type ApiTemplate,
} from "./remote-post";

/**
 * Set when the editor works with the API: on a post (`/content?publication=…&post=…`)
 * or on an email template (`…&template=…`). Email templates always come from the API then.
 */
export type RemotePost = {
  publicationId: string;
  publicationName: string;
  publicationSlug: string;
  emailPublication: EmailFooterPublication;
  /** Null when only an email template is open. */
  postId: string | null;
  canEditTemplates: boolean;
  canCreateCategories: boolean;
  /** Members and above change the publication's email settings. */
  canEditSettings: boolean;
  /** Contributors see the post inside the website, but not the website's other pages. */
  canEditWebsite: boolean;
  /** How emails went: not for contributors. */
  canReadResults: boolean;
  canManageSegments: boolean;
  /** Members and above publish; contributors send posts for review. */
  canPublish: boolean;
  campaignAudience: CampaignAudience;
  /** Published before, so a contributor can only look at it. */
  viewOnly: boolean;
  live: boolean;
  /** The live version is on the website, not only in people's inboxes. */
  onWeb: boolean;
  /** The one time this post was, or will be, emailed. */
  email: PostEmail;
  /** The publication's time zone, suggested when scheduling unless it is still UTC. */
  timeZone: string;
  /** Live, but the draft has edits that aren't published yet. */
  changesNotLive: boolean;
  inReview: boolean;
};
export type CategoryDirectory =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; items: PostCategory[]; creating: boolean };

type Snapshot = {
  library: ContentLibrary;
  error?: string;
  status: string;
  writable: boolean;
  /** API mode only: the draft has edits the API hasn't stored yet. */
  saving?: boolean;
  /** API mode only: someone else saved first, so these edits can only be kept as a copy. */
  conflict?: boolean;
  remote?: RemotePost;
  postCategories?: CategoryDirectory;
  /** API mode only: the post isn't ready to edit. */
  blocked?: "loading" | "missing" | "error";
};
let snapshot: Snapshot | null = null;
let repository: ReturnType<typeof createContentRepository> | undefined;
const listeners = new Set<() => void>();

// API mode: the draft as last saved, and the version the next save is based on.
let remote: {
  publicationId: string;
  postId: string | null;
  templateId: string | null;
  /** Email templates as the API last saved them, and the revision each next save is based on. */
  savedTemplates: SavedNewsletterTemplate[];
  revisions: Map<string, number>;
  saved: ArticleDocument | null;
  version: number;
  /** Author profile ids that exist in the API. */
  known: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
  running: Promise<void> | null;
  again: boolean;
  /** Drafts sent without getting an answer: one of them may be what the API has now. */
  unanswered: { post: ArticleDocument[]; templates: SavedNewsletterTemplate[] };
  /** The last save failed, so the latest edits are only in this page. */
  failed?: boolean;
  /** Saves again by itself after a connection problem. */
  retry?: ReturnType<typeof setTimeout>;
  retries: number;
  /** Someone else saved this first. Nothing more is sent until the editor reloads. */
  conflict?: { kind: "post" | "template"; id: string };
  /** The copy that keeps this version after a conflict. */
  copy?: Promise<{ kind: "post" | "template"; id: string }>;
  /** The person chose to leave without saving. */
  leaving?: boolean;
} | null = null;
const SAVE_DELAY = 800;
const RETRY_DELAYS = [2_000, 5_000, 15_000, 30_000];
const postUrl = () => "/publications/" + remote!.publicationId + "/posts/" + remote!.postId;

function initialize() {
  if (snapshot) return snapshot;
  const target = remotePostTarget(window.location.search);
  if (target) {
    remote = {
      ...target,
      saved: null,
      version: 0,
      known: new Set(),
      running: null,
      again: false,
      savedTemplates: [],
      revisions: new Map(),
      unanswered: { post: [], templates: [] },
      retries: 0,
    };
    window.addEventListener("beforeunload", (event) => {
      if (remote && !remote.leaving && (remote.timer || remote.running || remote.failed)) event.preventDefault();
    });
    window.addEventListener("online", () => {
      if (remote?.retry) void syncRemote();
    });
    void openRemote();
    return (snapshot = {
      library: localDraftLibrary(),
      status: "Loading…",
      writable: false,
      blocked: "loading",
    });
  }
  try {
    repository = createContentRepository(window.localStorage);
    const library = localDraftLibrary(repository.load() ?? undefined);
    return (snapshot = { library, status: "Saved on this browser", writable: true });
  } catch (error) {
    return (snapshot = {
      library: localDraftLibrary(),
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
    const dirty =
      (!!remote.postId && library.records[0]?.draft !== current.library.records[0]?.draft) ||
      library.templates !== current.library.templates;
    emit({ ...current, library, status: dirty ? "Saving…" : current.status, saving: dirty || current.saving });
    if (dirty) {
      clearTimeout(remote.timer);
      remote.timer = setTimeout(() => void syncRemote(), SAVE_DELAY);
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

const isViewOnly = (post: ApiFullPost | null, canPublish: boolean) =>
  !!post && !canPublish && (post.status !== "DRAFT" || !!post.publishedAt);

const remoteInfo = (
  post: ApiFullPost | null,
  options: Pick<RemotePost, "canPublish" | "canEditTemplates" | "canCreateCategories" | "canEditSettings" | "canEditWebsite" | "canReadResults" | "canManageSegments" | "publicationName" | "publicationSlug" | "emailPublication" | "timeZone">,
): RemotePost => ({
  publicationId: remote!.publicationId,
  postId: remote!.postId,
  canPublish: options.canPublish,
  campaignAudience: campaignAudienceFor(remote!.publicationId, post ?? { id: "" }),
  canEditTemplates: options.canEditTemplates,
  canCreateCategories: options.canCreateCategories,
  canEditSettings: options.canEditSettings,
  canEditWebsite: options.canEditWebsite,
  canReadResults: options.canReadResults,
  canManageSegments: options.canManageSegments,
  viewOnly: isViewOnly(post, options.canPublish),
  publicationName: options.publicationName,
  publicationSlug: options.publicationSlug,
  emailPublication: options.emailPublication,
  timeZone: options.timeZone,
  live: post?.status === "PUBLISHED",
  onWeb: post?.status === "PUBLISHED" && !!post.published?.onWeb,
  email: post?.email ?? null,
  changesNotLive:
    post?.status === "PUBLISHED" &&
    !!post.published &&
    post.published.sourceVersion !== post.version,
  inReview: !!post?.reviewRequestedAt && post.status !== "PUBLISHED",
});
const templatesUrl = () => "/publications/" + remote!.publicationId + "/templates";

async function loadTemplates() {
  const list = await api<{ items: ApiTemplate[] }>(templatesUrl());
  return Promise.all(list.items.map((t) => api<ApiTemplate>(templatesUrl() + "/" + t.id)));
}

async function openRemote() {
  const { publicationId } = remote!;
  try {
    const [post, authors, publication, templates] = await Promise.all([
      remote!.postId ? api<ApiFullPost>(postUrl()) : null,
      api<{ items: ApiAuthor[] }>("/publications/" + publicationId + "/authors"),
      api<ApiPublication>("/publications/" + publicationId),
      loadTemplates(),
    ]);
    const { templateId } = remote!;
    if (templateId && !templates.some((t) => t.id === templateId))
      throw Object.assign(new Error("Template not found"), { status: 404 });
    const profiles = new Map<string, AuthorProfile>();
    for (const a of [
      ...(post?.authors ?? []),
      ...authors.items.filter((a) => a.assignable !== false),
    ])
      profiles.set(a.id, toAuthorProfile(a));
    remote!.known = new Set([...authors.items.map((a) => a.id), ...(post?.authorIds ?? [])]);
    remote!.savedTemplates = templates.map(toSavedTemplate);
    for (const t of templates) remote!.revisions.set(t.id, t.revision);
    let record = articlePreviewRecord;
    if (post) {
      const article = toArticle(post);
      remote!.saved = article;
      remote!.version = post.version;
      record = {
        id: post.id,
        draft: article,
        ...(post.published ? { published: article } : {}),
        placeholder: false,
      };
    }
    const canPublish = publication.permissions.includes("posts.publish");
    const viewOnly = isViewOnly(post, canPublish);
    emit({
      library: {
        version: 1,
        authors: [...profiles.values()],
        records: [record],
        templates: remote!.savedTemplates,
        activeNewsletter: post ? "post:" + post.id : "template:" + templateId,
      },
      status: viewOnly ? "View only" : "All changes saved",
      writable: !viewOnly,
      remote: remoteInfo(post, {
        publicationName: publication.name,
        publicationSlug: publication.slug,
        timeZone: publication.timezone,
        emailPublication: { name: publication.name, logoUrl: publication.logoUrl, mailingAddress: publication.mailingAddress },
        canPublish,
        canEditTemplates: publication.permissions.includes("templates.edit"),
        canCreateCategories: publication.permissions.includes("categories.manage"),
        canEditSettings: publication.permissions.includes("publication.update"),
        canEditWebsite: publication.permissions.includes("website.edit"),
        canReadResults: publication.permissions.includes("analytics.read"),
        canManageSegments: publication.permissions.includes("subscribers.manage"),
      }),
    });
    if (post) void loadRemoteCategories();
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

const noAnswer = (error: ApiError) => !error.status || error.status >= 500;

/** Remembers what the API has of the post, so the next save starts from there. */
function postSaved(draft: ArticleDocument, post: ApiFullPost) {
  const r = remote!;
  r.version = post.version;
  r.saved = draft;
  r.unanswered.post = [];
  emit({ ...snapshot!, remote: remoteInfo(post, snapshot!.remote!) });
}

/**
 * After a conflict: whether the API has a version this editor sent or loaded, so only an answer
 * got lost. The next save then starts from that version.
 */
function isOwnPost(error: ApiError, sent: ArticleDocument) {
  const r = remote!;
  const post = error.current as ApiFullPost | undefined;
  const mine = post && [sent, ...r.unanswered.post, r.saved!].find((draft) => isSavedPost(post, draft, r.known));
  if (mine) postSaved(mine, post);
  return !!mine;
}

async function sendPost(draft: ArticleDocument, changes: Record<string, unknown>) {
  const r = remote!;
  try {
    postSaved(draft, await api<ApiFullPost>(postUrl(), { method: "PATCH", body: { version: r.version, ...changes } }));
  } catch (err) {
    const error = err as ApiError;
    if (error.code === "version_conflict" && isOwnPost(error, draft)) {
      r.again = true;
      return;
    }
    if (noAnswer(error)) r.unanswered.post.unshift(draft);
    throw err;
  }
}

/** Sends a template change, and remembers what the API has after each of its requests. */
async function sendTemplate(op: ReturnType<typeof templateOps>[number]) {
  const r = remote!;
  const saved = (template: SavedNewsletterTemplate, revision: number) => {
    r.revisions.set(op.id, revision);
    r.savedTemplates = r.savedTemplates.map((t) => (t.id === op.id ? template : t));
    r.unanswered.templates = r.unanswered.templates.filter((t) => t.id !== op.id);
  };
  /** False when an earlier request had reached the API: what is still missing is worked out again. */
  const send = async (method: string, path: string, after: Partial<SavedNewsletterTemplate>, design?: NewsletterDesign) => {
    const before = r.savedTemplates.find((t) => t.id === op.id)!;
    const template = { ...before, ...after };
    try {
      const { revision } = await api<ApiTemplate>(templatesUrl() + "/" + op.id + path, {
        method,
        body: { revision: r.revisions.get(op.id)!, ...design },
      });
      saved(template, revision);
      return true;
    } catch (err) {
      const error = err as ApiError;
      const current = error.current as ApiTemplate | undefined;
      const mine = error.code === "version_conflict" && current &&
        [template, ...r.unanswered.templates.filter((t) => t.id === op.id), before].find((t) => isSavedTemplate(current, t));
      if (mine) {
        saved(mine, current.revision);
        r.again = true;
        return false;
      }
      if (noAnswer(error)) r.unanswered.templates.unshift(template);
      throw err;
    }
  };
  if (op.type === "discard") return send("DELETE", "/draft", { draft: undefined });
  return await send("PUT", "/draft", { draft: op.design }, op.design) &&
    (op.type === "draft" || send("POST", "/save", { ...op.design, draft: undefined }));
}

function stopForConflict(kind: "post" | "template", id: string) {
  const r = remote!;
  clearTimeout(r.timer);
  Object.assign(r, { conflict: { kind, id }, failed: true, timer: undefined, again: false });
  emit({
    ...snapshot!,
    status: "Not saved",
    saving: false,
    writable: false,
    conflict: true,
    error:
      "Someone else saved this " +
      kind +
      " while you were editing. Save yours as a copy, or reload the editor to get their version without your latest changes.",
  });
}

/** Sends the open post's and the templates' changes to the API; one save at a time. */
function syncRemote(): Promise<void> {
  if (!remote || remote.conflict) return Promise.resolve();
  clearTimeout(remote.timer);
  clearTimeout(remote.retry);
  remote.timer = remote.retry = undefined;
  if (remote.running) {
    remote.again = true;
    return remote.running;
  }
  const r = remote;
  r.running = (async () => {
    do {
      r.again = false;
      const library = snapshot!.library;
      let sending: { kind: "post" | "template"; id: string } = { kind: "post", id: r.postId ?? "" };
      try {
        if (r.postId) {
          const draft = library.records[0].draft;
          const changes = postChanges(r.saved!, draft, r.known);
          if (Object.keys(changes).length) await sendPost(draft, changes);
        }
        for (const op of templateOps(r.savedTemplates, library.templates ?? [])) {
          sending = { kind: "template", id: op.id };
          if (!(await sendTemplate(op))) break;
        }
        r.failed = false;
        r.retries = 0;
        emit({
          ...snapshot!,
          status: r.again || r.timer ? "Saving…" : "All changes saved",
          saving: r.again || !!r.timer,
          error: undefined,
        });
      } catch (err) {
        const e = err as ApiError;
        if (e.code === "version_conflict") stopForConflict(sending.kind, sending.id);
        else {
          r.failed = true;
          if (noAnswer(e))
            r.retry = setTimeout(() => void syncRemote(), RETRY_DELAYS[Math.min(r.retries++, RETRY_DELAYS.length - 1)]);
          emit({
            ...snapshot!,
            status: "Not saved",
            saving: !!r.timer,
            writable: true,
            error: e.fieldErrors[0]?.message ?? e.message,
          });
        }
        return;
      }
    } while (r.again);
  })().finally(() => {
    r.running = null;
  });
  return r.running;
}

/** Saves any pending edits now, e.g. before leaving the editor. False when some still aren't saved. */
export async function flushRemotePost() {
  do await syncRemote();
  while (remote && !remote.failed && (remote.running || remote.timer));
  return !remote?.failed;
}

/** Opens `href` without the browser asking again about edits the person chose to leave behind. */
export function leaveWithoutSaving(href: string) {
  if (remote) remote.leaving = true;
  window.location.assign(href);
}

/** After a conflict: saves this version as a new post or template, once, and returns which. */
export function saveConflictCopy() {
  const r = remote!;
  const { kind, id } = r.conflict!;
  const body = () => {
    if (kind === "post") return postCopy(snapshot!.library.records[0].draft);
    const template = snapshot!.library.templates!.find((t) => t.id === id)!;
    const { name, body, email } = template.draft ?? template;
    return { name: copyName(name, 80), body, email };
  };
  r.copy ??= api<{ id: string }>("/publications/" + r.publicationId + "/" + kind + "s", { method: "POST", body: body() }).then(
    (copy) => {
      r.failed = false; // Nothing is lost by leaving now.
      return { kind, id: copy.id };
    },
    (error: ApiError) => {
      r.copy = undefined;
      emit({ ...snapshot!, error: "Your copy wasn’t saved. " + (error.fieldErrors[0]?.message ?? error.message) });
      throw error;
    },
  );
  return r.copy;
}

export async function saveRemoteCampaignAudience(
  audience: CampaignAudience,
  updateTier = true,
  previous?: CampaignAudience,
) {
  const r = remote;
  if (!r?.postId || !snapshot?.remote?.canPublish) throw new Error("Open a post to change its email audience.");
  await syncRemote();
  while (r.running) await r.running;
  if (!snapshot?.remote?.canPublish || remote !== r) throw new Error("The open post changed. Try again.");
  if (r.conflict) throw new Error("The audience wasn’t changed because someone else saved this post.");
  if (snapshot.error) throw new Error("The audience wasn’t changed because your draft isn’t saved. Save it, then try again.");
  if (previous && !sameCampaignAudience(previous, snapshot.remote.campaignAudience)) {
    throw new Error("This draft’s audience changed. Reopen the audience picker to review it.");
  }
  if (!useSegmentsApi) {
    saveDemoAudience(r.publicationId, r.postId, audience);
    emit({ ...snapshot, remote: { ...snapshot.remote, campaignAudience: audience } });
    return;
  }
  const request = api<ApiFullPost>(postUrl(), {
    method: "PATCH",
    body: { version: r.version, ...audienceChanges(audience, updateTier) },
  });
  r.running = request.then(() => undefined, () => undefined);
  try {
    const post = await request;
    r.version = post.version;
    emit({ ...snapshot!, remote: remoteInfo(post, snapshot!.remote!) });
  } catch (err) {
    const error = err as ApiError;
    if (error.code !== "version_conflict") throw err;
    if (!isOwnPost(error, r.saved!)) {
      stopForConflict("post", r.postId);
      throw new Error("The audience wasn’t changed because someone else saved this post.");
    }
    // Only the audience differs. It may be this same change, when its first answer got lost.
    if (!sameCampaignAudience(audience, snapshot!.remote!.campaignAudience))
      throw new Error("This draft’s audience changed. Reopen the audience picker to review it.");
  } finally {
    r.running = null;
    if (r.again) void syncRemote();
  }
}

/** Saves everything that is still waiting, or throws when it can't be saved. */
async function savePending() {
  await syncRemote();
  // An audience save may have been running, with draft edits queued behind it.
  while (remote!.running) await remote!.running;
  if (snapshot!.error) throw new Error(snapshot!.error);
}

/** Publishes the saved draft on the website without emailing it, or sends it for review when the person can't publish. */
export async function publishRemotePost(): Promise<"published" | "review"> {
  await savePending();
  const canPublish = snapshot!.remote!.canPublish;
  const post = await api<ApiFullPost>(postUrl() + (canPublish ? "/publish" : "/request-review"), {
    method: "POST",
    body: canPublish ? { version: remote!.version, email: false } : undefined,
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
    remote: remoteInfo(post, snapshot!.remote!),
  });
  return canPublish ? "published" : "review";
}

/** Reads how far the post's email and publishing are. The draft being edited stays as it is. */
export async function refreshRemotePost() {
  const r = remote;
  if (!r?.postId || !snapshot?.remote) return;
  const { version } = r;
  const post = await api<ApiFullPost>(postUrl()).catch(() => null);
  // An answer from before a save that ran meanwhile would be out of date.
  if (!post || remote !== r || r.running || r.version !== version) return;
  emit({ ...snapshot, remote: remoteInfo(post, snapshot.remote) });
}

/** Saves the draft and queues its one email. */
async function sendRemotePost(request: EmailDispatch): Promise<EmailSend> {
  if (!useSegmentsApi) throw new Error("Sample audiences can’t be emailed.");
  await savePending();
  // The API emails the audience saved on the post, so it has to be the one that was reviewed.
  if (request.audience !== snapshot!.remote!.campaignAudience.audience)
    throw new Error("This draft’s audience changed. Review who gets it, then send again.");
  const { publicationId, postId, version } = remote!;
  try {
    return await api<EmailSend>(postUrl() + "/send", {
      method: "POST",
      body: {
        version,
        audience: request.audience,
        ...(request.when === "later" && {
          scheduledAt: request.scheduledAt,
          timeZone: request.timeZone,
        }),
      },
    });
  } catch (error) {
    if ((error as ApiError).code === "version_conflict") {
      if (isOwnPost(error as ApiError, remote!.saved!))
        throw new Error("This email wasn’t sent because the draft had just changed. Review it, then send again.");
      stopForConflict("post", postId!);
      throw new Error("This email wasn’t sent because someone else saved this post.");
    }
    // Sent from another tab or by someone else, or the first answer got lost: show that email.
    const sent = (error as ApiError).code === "already_sent" &&
      (await listEmailSends(publicationId, postId!).catch(() => null))?.sends[0];
    if (sent) return sent;
    throw error;
  }
}

/** What the Send window does with the open post. Each change also updates the editor's buttons. */
export const deliveryActions: EmailDeliveryActions = {
  sendTest: async (recipients) => {
    await savePending();
    await sendTestEmails(remote!.publicationId, remote!.postId!, recipients);
  },
  send: (request) => emailChanged(sendRemotePost(request)),
  getStatus: async (id) => {
    const send = await getEmailSend(remote!.publicationId, id);
    if (send.state !== snapshot?.remote?.email?.state) void refreshRemotePost();
    return toDeliveryStatus(send);
  },
  cancel: (id) => emailChanged(cancelEmailSend(remote!.publicationId, id)),
  reschedule: (id, timing) => emailChanged(rescheduleEmailSend(remote!.publicationId, id, timing)),
  retry: (id) => emailChanged(retryEmailSend(remote!.publicationId, id)),
};

async function emailChanged(operation: Promise<EmailSend>) {
  try {
    return toDeliveryStatus(await operation);
  } finally {
    void refreshRemotePost();
  }
}

/** Creates a new API post from a newsletter design and returns its id. */
export async function createRemotePost(
  design: { body: unknown; email: unknown },
  templateId?: string,
) {
  const post = await api<ApiFullPost>("/publications/" + remote!.publicationId + "/posts", {
    method: "POST",
    body: {
      title: "Untitled post",
      body: design.body,
      emailLayout: design.email,
      // Remember which of the publication's templates the post started from.
      ...(templateId && remote!.revisions.has(templateId) && { emailTemplateId: templateId }),
    },
  });
  return post.id;
}

/** Saves a design as a new email template of the publication and returns its id. */
export async function createRemoteTemplate(design: NewsletterDesign) {
  const created = await api<ApiTemplate>(templatesUrl(), {
    method: "POST",
    body: { name: design.name.trim(), body: design.body, email: design.email },
  });
  const template = toSavedTemplate(created);
  const r = remote!;
  r.revisions.set(template.id, created.revision);
  r.savedTemplates = [...r.savedTemplates, template];
  changeContent((library) => ({
    ...library,
    templates: [...(library.templates ?? []), template],
  }));
  return template.id;
}

/** Saves an author profile to the API and makes it available in the picker. */
export async function saveRemoteAuthor(profile: AuthorProfile) {
  const r = remote!;
  const isNew = !r.known.has(profile.id);
  const saved = await api<ApiAuthor>(
    "/publications/" + r.publicationId + "/authors" + (isNew ? "" : "/" + profile.id),
    {
      method: isNew ? "POST" : "PATCH",
      body: {
        displayName: profile.displayName,
        bio: profile.bio || null,
        avatarAssetId: profile.avatarAssetId,
      },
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

const categoriesUrl = (publicationId: string) => "/publications/" + publicationId + "/categories";

export async function loadRemoteCategories() {
  const r = remote;
  if (!r?.postId || !snapshot || snapshot.postCategories?.state === "loading") return;
  emit({ ...snapshot, postCategories: { state: "loading" } });
  try {
    const { items } = await api<{ items: PostCategory[] }>(categoriesUrl(r.publicationId));
    if (remote === r && snapshot)
      emit({ ...snapshot, postCategories: { state: "ready", items, creating: false } });
  } catch (error) {
    if (remote === r && snapshot)
      emit({
        ...snapshot,
        postCategories: {
          state: "error",
          message: error instanceof Error ? error.message : "Categories could not be loaded.",
        },
      });
  }
}

export function selectRemoteCategory(id: string, selected: boolean) {
  const postId = remote?.postId;
  if (!postId) return;
  changeContent((library) => {
    const draft = library.records.find((record) => record.id === postId)?.draft;
    if (!draft) return library;
    const directory = snapshot?.postCategories;
    const options = selected
      ? (directory?.state === "ready" ? directory.items : [])
      : draft.categories;
    const category = options?.find((item) => item.id === id);
    if (!category) {
      if (selected) throw new Error("This category is unavailable. Reload the categories and try again.");
      return library;
    }
    const next = withPostCategory(draft, category, selected);
    return next === draft ? library : updateArticleDraft(library, postId, next);
  });
}

export async function createRemoteCategory(name: string) {
  const r = remote;
  const current = snapshot;
  const directory = current?.postCategories;
  if (!r?.postId || !current?.writable || !current.remote?.canCreateCategories ||
      directory?.state !== "ready" || directory.creating) return;
  const existing = directory.items.find((item) => item.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    selectRemoteCategory(existing.id, true);
    return;
  }
  const selected = current.library.records[0]?.draft.categories ?? [];
  if (selected.length >= MAX_POST_CATEGORIES)
    throw new Error("Remove a category before adding another.");
  emit({ ...current, postCategories: { ...directory, creating: true } });
  try {
    const category = await api<PostCategory>(categoriesUrl(r.publicationId), {
      method: "POST",
      body: { name },
    });
    if (remote !== r || !snapshot || snapshot.postCategories?.state !== "ready") return;
    const items = [...snapshot.postCategories.items.filter((item) => item.id !== category.id), category]
      .sort((first, second) => first.name.localeCompare(second.name));
    emit({ ...snapshot, postCategories: { state: "ready", items, creating: true } });
    selectRemoteCategory(category.id, true);
  } finally {
    if (remote === r && snapshot && snapshot.postCategories?.state === "ready")
      emit({ ...snapshot, postCategories: { ...snapshot.postCategories, creating: false } });
  }
}
