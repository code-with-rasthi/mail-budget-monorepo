"use client";
import { useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import type { ApiError } from "@/lib/api";
import {
  createPost,
  deletePost,
  newPostTemplates,
  postEditorHref,
  publishPost,
  requestReview,
  toPostRow,
  unpublishPost,
  updatePost,
  usePosts,
  type PostRow,
} from "@/dashboard/posts-api";
import { Icon } from "./icon";
import { PostEmailStatus } from "./post-email-status";
import { Badge, Button, ChannelIcons, Empty, Field, Modal, Pagination, Panel, Tabs } from "./ui";
import s from "./dashboard.module.css";

const PAGE_SIZE = 6;

export function formatPostDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Website and Email checkboxes; a post always goes out on at least one of them. */
function ChannelChoice({
  web,
  email,
  disabled,
  onChange,
}: {
  web: boolean;
  email: boolean;
  disabled?: boolean;
  onChange: (next: { publishOnWeb: boolean; sendEmail: boolean }) => void;
}) {
  return (
    <fieldset>
      <legend className={s.muted}>Where this post goes</legend>
      <div className={s.actions} style={{ marginTop: 8 }}>
        <label className={s.checkLabel}>
          <input
            type="checkbox"
            checked={web}
            disabled={disabled || (web && !email)}
            onChange={(e) => onChange({ publishOnWeb: e.target.checked, sendEmail: email })}
          />
          Website
        </label>
        <label className={s.checkLabel}>
          <input
            type="checkbox"
            checked={email}
            disabled={disabled || (email && !web)}
            onChange={(e) => onChange({ publishOnWeb: web, sendEmail: e.target.checked })}
          />
          Email
        </label>
      </div>
    </fieldset>
  );
}

type TemplateLoad =
  | { state: "loading" }
  | ({ state: "ready" } & Awaited<ReturnType<typeof newPostTemplates>>)
  | { state: "error"; message: string };

/** "New Post": creates a draft in the API, then opens it in the editor. */
export function PostComposer({ onClose }: { onClose: () => void }) {
  const { publication } = useDashboard();
  return <NewPostForm key={publication.id} publicationId={publication.id} onClose={onClose} />;
}

function NewPostForm({ publicationId, onClose }: { publicationId: string; onClose: () => void }) {
  const [channels, setChannels] = useState({ publishOnWeb: true, sendEmail: true });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [templates, setTemplates] = useState<TemplateLoad>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [chosenTemplate, setChosenTemplate] = useState<string | null>(null);
  const ready = templates.state === "ready" ? templates : null;
  const defaultTemplate = ready?.companion
    ?? ready?.catalog.find(({ catalogKey }) => catalogKey === "weekly-letter")
    ?? ready?.catalog[0]
    ?? ready?.mine[0];
  const templateId = chosenTemplate ?? defaultTemplate?.id ?? "";

  useEffect(() => {
    let active = true;
    newPostTemplates(publicationId)
      .then((result) => active && setTemplates({ state: "ready", ...result }))
      .catch((err: ApiError) => active && setTemplates({ state: "error", message: err.message }));
    return () => {
      active = false;
    };
  }, [publicationId, attempt]);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving || !ready || !templateId) return;
    const form = new FormData(e.currentTarget);
    const title = String(form.get("title") ?? "").trim();
    const excerpt = String(form.get("excerpt") ?? "").trim();
    if (!title) return setError("Give your post a title.");
    setSaving(true);
    setError("");
    try {
      const post = await createPost(publicationId, {
        title,
        excerpt,
        ...channels,
        emailTemplateId: templateId,
      });
      window.location.assign(postEditorHref(publicationId, post.id));
    } catch (err) {
      setError((err as ApiError).message);
      setSaving(false);
    }
  }
  return (
    <Modal title="Create a new post" onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Post title">
          <input name="title" required maxLength={200} placeholder="A story worth sharing" />
        </Field>
        <Field label="Excerpt">
          <textarea
            name="excerpt"
            maxLength={1000}
            placeholder="Give readers a reason to open your story…"
          />
        </Field>
        <Field
          label="Email template"
          hint={ready?.companion ? ready.companion.name + " matches your website design." : undefined}
        >
          <select
            value={templateId}
            onChange={(e) => setChosenTemplate(e.target.value)}
            disabled={saving || !templateId}
          >
            {templates.state === "loading" && <option value="">Loading templates…</option>}
            {templates.state === "error" && <option value="">Templates couldn’t be loaded</option>}
            {ready && !templateId && <option value="">No email templates available</option>}
            {ready && (
              <>
                {!!ready.catalog.length && (
                  <optgroup label="Default templates">
                    {ready.catalog.map((template) => (
                      <option key={template.id} value={template.id}>{template.name}</option>
                    ))}
                  </optgroup>
                )}
                {!!ready.mine.length && (
                  <optgroup label="My Templates">
                    {ready.mine.map((template) => (
                      <option key={template.id} value={template.id}>{template.name}</option>
                    ))}
                  </optgroup>
                )}
              </>
            )}
          </select>
        </Field>
        {templates.state === "error" && (
          <div className={s.formActions}>
            <p className={s.fieldError} role="alert">Email templates couldn’t be loaded. {templates.message}</p>
            <Button
              onClick={() => {
                setTemplates({ state: "loading" });
                setChosenTemplate(null);
                setAttempt((value) => value + 1);
              }}
              disabled={saving}
            >
              Retry
            </Button>
          </div>
        )}
        <ChannelChoice
          web={channels.publishOnWeb}
          email={channels.sendEmail}
          onChange={setChannels}
        />
        <p className={s.info}>
          The post starts as a draft and opens in the editor. You can change where it goes until you
          publish.
        </p>
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div className={s.formActions}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={saving || !templateId}>
            {saving ? "Creating…" : "Create and write"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PostsScreen() {
  const { publication, notify } = useDashboard();
  const { load, reload } = usePosts(publication.id);
  const [tab, setTab] = useState("All");
  const [sort, setSort] = useState("default");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<PostRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Rows changed in this session, so the list updates without a reload (null = deleted).
  const [changed, setChanged] = useState<Record<string, PostRow | null>>({});
  const canPublish = publication.permissions?.includes("posts.publish") ?? true;

  if (load.state === "loading") return <p className={s.pageStatus}>Loading your posts…</p>;
  if (load.state === "error")
    return (
      <Panel>
        <Empty title="Your posts couldn’t be loaded" description={load.message}>
          <Button onClick={reload}>Try again</Button>
        </Empty>
      </Panel>
    );

  const rows = load.rows
    .map((row) => (row.id in changed ? changed[row.id] : row))
    .filter((row): row is PostRow => !!row);
  const filtered = rows.filter((p) => tab === "All" || p.status === tab);
  if (sort === "title") filtered.sort((a, b) => a.title.localeCompare(b.title));
  if (sort === "date") filtered.sort((a, b) => b.date.localeCompare(a.date));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
  const viewing = rows.find((row) => row.id === viewingId);
  const pub = publication.id;

  async function run(action: () => Promise<PostRow | null>, done: string) {
    setBusy(true);
    setError("");
    try {
      const row = await action();
      if (row) setChanged((c) => ({ ...c, [row.id]: row }));
      notify(done);
      return true;
    } catch (err) {
      const e = err as ApiError;
      setError(
        e.code === "version_conflict"
          ? "This post changed since the list loaded. Reload the page and try again."
          : e.message,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={s.toolbar}>
        <Tabs
          value={tab}
          onChange={(v) => {
            setTab(v);
            setPage(1);
          }}
          items={["All", "Published", "Scheduled", "Draft"].map((v) => ({
            value: v,
            label: v === "All" ? "All Posts" : v === "Draft" ? "Drafts" : v,
            count: rows.filter((p) => v === "All" || p.status === v).length,
          }))}
        />
      </div>
      <Panel>
        {filtered.length ? (
          <>
            <div className={s.tableScroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th scope="col" aria-sort={sort === "title" ? "ascending" : "none"}>
                      <button onClick={() => setSort("title")}>
                        Title
                        {sort === "title" && <Icon name="down" size={12} />}
                      </button>
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Goes to</th>
                    <th scope="col" aria-sort={sort === "date" ? "descending" : "none"}>
                      <button onClick={() => setSort("date")}>
                        Date
                        {sort === "date" && <Icon name="down" size={12} />}
                      </button>
                    </th>
                    <th scope="col">
                      <span className={s.srOnly}>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered
                    .slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
                    .map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div className={s.tableTitle + " " + s.postTitle} data-status={p.status}>
                            <button
                              onClick={() => {
                                setError("");
                                setViewingId(p.id);
                              }}
                            >
                              {p.title}
                            </button>
                            <small>{p.note || p.post.byline || "Live"}</small>
                          </div>
                        </td>
                        <td>
                          <Badge status={p.status} />
                        </td>
                        <td>
                          <ChannelIcons channels={p.channels} />
                        </td>
                        <td>
                          {p.status === "Published" ? "" : "Edited "}
                          {formatPostDate(p.date)}
                        </td>
                        <td>
                          <a
                            className={s.editButton}
                            aria-label={"Edit " + p.title}
                            title="Open in the editor"
                            href={postEditorHref(pub, p.id)}
                          >
                            <Icon name="edit" size={16} />
                          </a>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {filtered.length > PAGE_SIZE && (
              <Pagination
                page={currentPage}
                total={filtered.length}
                size={PAGE_SIZE}
                onChange={setPage}
              />
            )}
          </>
        ) : (
          <Empty
            title="No posts yet"
            description={
              rows.length
                ? "No posts match this filter."
                : "Write your first post. You choose whether it goes to your website, your subscribers’ inboxes, or both."
            }
          >
            {rows.length > 0 && <Button onClick={() => setTab("All")}>Show all posts</Button>}
            <Button variant="primary" onClick={() => setCreating(true)}>
              Create post
            </Button>
          </Empty>
        )}
      </Panel>
      {creating && <PostComposer onClose={() => setCreating(false)} />}
      {viewing && (
        <Modal title="Post details" onClose={() => setViewingId(null)}>
          <Badge status={viewing.status} />
          {viewing.note && <span className={s.muted}> {viewing.note}</span>}
          <h2 className={s.detailTitle}>{viewing.title}</h2>
          <p className={s.muted}>{viewing.post.byline || publication.name}</p>
          <dl className={s.detailMeta}>
            <div>
              <dt>{viewing.status === "Published" ? "Published" : "Last edited"}</dt>
              <dd>{formatPostDate(viewing.date)}</dd>
            </div>
            <div>
              <dt>Address</dt>
              <dd>/articles/{viewing.post.slug}</dd>
            </div>
          </dl>
          <ChannelChoice
            web={viewing.post.publishOnWeb}
            email={viewing.post.sendEmail}
            disabled={busy}
            onChange={(next) =>
              run(
                async () => toPostRow(await updatePost(pub, viewing.post, next)),
                "Saved where this post goes.",
              )
            }
          />
          {viewing.post.sendEmail && (
            <PostEmailStatus
              key={viewing.id}
              publicationId={pub}
              postId={viewing.id}
              published={viewing.status === "Published"}
            />
          )}
          <p className={s.detailBody}>{viewing.excerpt || "No excerpt added yet."}</p>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <div className={s.previewActions}>
            {canPublish && (viewing.status !== "Published" || viewing.note) && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(
                    async () => toPostRow(await publishPost(pub, viewing.post)),
                    "“" + viewing.title + "” is published.",
                  )
                }
              >
                {viewing.status === "Published"
                  ? "Publish changes"
                  : viewing.post.sendEmail && !viewing.post.publishedAt
                    ? "Publish and email"
                    : "Publish"}
              </Button>
            )}
            {canPublish && viewing.status === "Published" && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(
                    async () => toPostRow(await unpublishPost(pub, viewing.post)),
                    "“" + viewing.title + "” is unpublished.",
                  )
                }
              >
                Unpublish
              </Button>
            )}
            {!canPublish && viewing.status !== "Published" && !viewing.post.reviewRequestedAt && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(
                    async () => toPostRow(await requestReview(pub, viewing.post)),
                    "Sent to an editor for review.",
                  )
                }
              >
                Send for review
              </Button>
            )}
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                setError("");
                setRemoving(viewing);
                setViewingId(null);
              }}
            >
              Delete
            </Button>
            <a className={s.button + " " + s.primary} href={postEditorHref(pub, viewing.id)}>
              Open in editor
              <Icon name="edit" size={14} />
            </a>
          </div>
        </Modal>
      )}
      {removing && (
        <Modal title="Delete this post?" onClose={() => setRemoving(null)}>
          <p className={s.muted}>
            “{removing.title}” will be removed from your posts
            {removing.status === "Published" ? " and from your website" : ""}.
          </p>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <div className={s.formActions}>
            <Button onClick={() => setRemoving(null)}>Keep post</Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                const id = removing.id;
                const ok = await run(async () => {
                  await deletePost(pub, removing.post);
                  setChanged((c) => ({ ...c, [id]: null }));
                  return null;
                }, "Post deleted.");
                if (ok) setRemoving(null);
              }}
            >
              Delete post
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
