"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { can, canDeletePost, canEditPost } from "@/dashboard/access";
import { useAccount } from "@/dashboard/account";
import { useDashboard } from "@/dashboard/store";
import { useSegmentsApi } from "@/dashboard/segment-source";
import type { ApiError } from "@/lib/api";
import {
  audienceChanges,
  audienceOf,
  createPost,
  deletePost,
  newPostTemplates,
  postEditorHref,
  postPublishWarning,
  postSendHref,
  publishPost,
  requestReview,
  toPostRow,
  unpublishPost,
  updatePost,
  usePosts,
  type PostRow,
} from "@/dashboard/posts-api";
import { MissingReplyNote } from "@/content/missing-reply-note";
import type { PublishWarning } from "@/content/sample-content";
import { SampleContentDialog } from "@/content/sample-content-dialog";
import { emailRate, useEmailSends } from "@/dashboard/email-sends";
import { Icon } from "./icon";
import { CampaignAudiencePicker } from "./campaign-audience";
import { PostEmailStatus } from "./post-email-status";
import { Badge, Button, ChannelIcons, Empty, Field, Modal, Pagination, Panel, Search, Tabs } from "./ui";
import s from "./dashboard.module.css";

const PAGE_SIZE = 6;
const audienceLabels = { EVERYONE: "Everyone", FREE: "Free only", PAID: "Paid only" };

export function formatPostDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatPostListDate(iso: string) {
  const date = new Date(iso);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

/** Website and Email checkboxes; a post always goes out on at least one of them. */
function ChannelChoice({
  web,
  email,
  disabled,
  emailed,
  onChange,
}: {
  web: boolean;
  email: boolean;
  disabled?: boolean;
  /** Its email is planned or done, so Email can't be changed anymore. */
  emailed?: boolean;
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
            disabled={disabled || emailed || (email && !web)}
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
export function PostComposer({ onClose, segment }: { onClose: () => void; segment?: { id: string; name: string } }) {
  const { publication } = useDashboard();
  return <NewPostForm key={publication.id} publicationId={publication.id} onClose={onClose} segment={segment} />;
}

function NewPostForm({ publicationId, onClose, segment }: { publicationId: string; onClose: () => void; segment?: { id: string; name: string } }) {
  const [channels, setChannels] = useState({ publishOnWeb: !segment, sendEmail: true });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [templates, setTemplates] = useState<TemplateLoad>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [chosenTemplate, setChosenTemplate] = useState<string | null>(null);
  const ready = templates.state === "ready" ? templates : null;
  const defaultTemplate = ready?.selected;
  const templateId = chosenTemplate ?? defaultTemplate?.id ?? ready?.blank?.id ?? "";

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
        ...(segment ? { emailIncludeSegments: [segment.id] } : {}),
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
          hint={ready?.publicationDefault
            ? ready.publicationDefault.name + " is the publication default."
            : ready?.companion ? ready.companion.name + " matches your website design." : undefined}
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
                {ready.blank && <option value={ready.blank.id}>Start from scratch</option>}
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
        {segment && <p className={s.info}>Email audience: {segment.name}</p>}
        <ChannelChoice
          web={channels.publishOnWeb}
          email={channels.sendEmail}
          onChange={setChannels}
        />
        <p className={s.info}>
          The post starts as a draft and opens in the editor. There, Publish puts it on your website
          and Send emails it to your subscribers.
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
  const { me } = useAccount();
  const { load, reload } = usePosts(publication.id);
  const canReadResults = can(publication, "analytics.read");
  const sends = useEmailSends(publication.id, canReadResults);
  const [tab, setTab] = useState("All");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("default");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<PostRow | null>(null);
  const [sampleWarning, setSampleWarning] = useState<(PublishWarning & { row: PostRow }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Rows changed in this session, so the list updates without a reload (null = deleted).
  const [changed, setChanged] = useState<Record<string, PostRow | null>>({});
  const canPublish = can(publication, "posts.publish");

  if (load.state === "error")
    return (
      <Panel>
        <Empty title="Your posts couldn’t be loaded" description={load.message}>
          <Button onClick={reload}>Try again</Button>
        </Empty>
      </Panel>
    );

  const loading = load.state === "loading";
  const rows = (load.state === "ready" ? load.rows : [])
    .map((row) => (row.id in changed ? changed[row.id] : row))
    .filter((row): row is PostRow => !!row);
  const query = search.trim();
  const normalizedQuery = query.toLowerCase();
  const matches = rows.filter((post) =>
    [post.title, post.excerpt, post.post.byline].some((value) =>
      value.toLowerCase().includes(normalizedQuery),
    ),
  );
  const filtered = matches.filter((p) => tab === "All" || p.status === tab);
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

  const publish = (row: PostRow) =>
    run(async () => toPostRow(await publishPost(pub, row.post)), "“" + row.title + "” is on your website." +
      (row.canSend ? " It isn’t emailed yet: use Send for that." : ""));

  /** Publishes, unless the template's sample content is still there: then the writer decides. */
  async function checkAndPublish(row: PostRow) {
    setBusy(true);
    setError("");
    try {
      const warning = await postPublishWarning(pub, row.post);
      if (warning) {
        setSampleWarning({ row, ...warning });
        return;
      }
    } catch (err) {
      setError((err as ApiError).message);
      return;
    } finally {
      setBusy(false);
    }
    await publish(row);
  }

  return (
    <>
      <div className={`${s.toolbar} ${s.postsToolbar}`}>
        <Tabs
          label="Filter posts by status"
          value={tab}
          onChange={(v) => {
            setTab(v);
            setPage(1);
          }}
          items={["All", "Published", "Scheduled", "Draft"].map((v) => ({
            value: v,
            label: v === "All" ? "All Posts" : v === "Draft" ? "Drafts" : v,
            count: loading ? undefined : matches.filter((p) => v === "All" || p.status === v).length,
          }))}
        />
        <Search
          value={search}
          label="Search posts"
          placeholder="Search posts…"
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
        />
      </div>
      <Panel className={s.postsPanel}>
        {loading ? (
          <div className={s.postsSkeleton} role="status">
            <span className={s.srOnly}>Loading your posts…</span>
            {Array.from({ length: PAGE_SIZE }, (_, index) => (
              <div key={index} aria-hidden="true">
                <span><i /><i /></span><i /><i /><i /><i /><i /><i />
              </div>
            ))}
          </div>
        ) : filtered.length ? (
          <>
            <div className={s.tableScroll}>
              <table className={`${s.table} ${s.postsTable}`} role="table" aria-label="Posts">
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" aria-sort={sort === "title" ? "ascending" : "none"}>
                      <button onClick={() => setSort("title")}>
                        Title
                        {sort === "title" && <Icon name="down" size={12} />}
                      </button>
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Audience</th>
                    <th scope="col">Sent to</th>
                    <th scope="col" aria-sort={sort === "date" ? "descending" : "none"}>
                      <button onClick={() => setSort("date")}>
                        Date
                        {sort === "date" && <Icon name="down" size={12} />}
                      </button>
                    </th>
                    {canReadResults && <th scope="col">Opens</th>}
                    <th scope="col">
                      <span className={s.srOnly}>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {filtered
                    .slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
                    .map((p) => (
                      <tr key={p.id} role="row" data-status={p.status}>
                        <td role="cell">
                          <div className={`${s.tableTitle} ${s.postTitle}`}>
                            <button
                              onClick={() => {
                                setError("");
                                setViewingId(p.id);
                              }}
                            >
                              {p.title}
                            </button>
                            <small>{p.note || p.excerpt || p.post.byline || "Live"}</small>
                          </div>
                        </td>
                        <td role="cell">
                          <Badge status={p.status} />
                        </td>
                        <td role="cell">
                          <span className={s.postMobileLabel}>Audience</span>
                          {p.post.audience ? (audienceLabels[p.post.audience] ?? "—") : "—"}
                        </td>
                        <td role="cell">
                          <span className={s.postMobileLabel}>Sent to</span>
                          <ChannelIcons channels={p.channels} />
                        </td>
                        <td role="cell">
                          <span className={s.postMobileLabel}>Date</span>
                          {p.status === "Published" ? "" : "Edited "}
                          <time dateTime={p.date} title={formatPostDate(p.date)}>{formatPostListDate(p.date)}</time>
                        </td>
                        {canReadResults && (
                          <td role="cell">
                            <span className={s.postMobileLabel}>Opens</span>
                            <span>{emailRate(sends?.filter((send) => send.postId === p.id) ?? null, "openCount")}</span>
                          </td>
                        )}
                        <td role="cell">
                          <a
                            className={s.editButton}
                            aria-label={(canEditPost(publication, p.post) ? "Edit " : "View ") + p.title}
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
          <div className={s.postsEmpty} aria-live="polite">
            <span aria-hidden="true"><Icon name={query || tab !== "All" ? "search" : "posts"} size={44} /></span>
            {query || tab !== "All" ? (
              <>
                <h3>{query ? `No posts match “${query}”` : "No posts in this filter"}</h3>
                <p>{query ? "Check the spelling or try fewer words." : "Choose another status to see more posts."}</p>
                <Button onClick={() => {
                  if (query) setSearch("");
                  else setTab("All");
                  setPage(1);
                }}>
                  {query ? "Clear search" : "Show all posts"}
                </Button>
              </>
            ) : (
              <>
                <h3>Write your first post</h3>
                <p>Posts go to your website, your subscribers’ inboxes, or both.</p>
                <div className={s.postsEmptyActions}>
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    <Icon name="plus" size={16} /> New post
                  </Button>
                  <Link className={`${s.button} ${s.secondary}`} href="/dashboard/email-templates">
                    Browse email templates
                  </Link>
                </div>
              </>
            )}
          </div>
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
            disabled={busy || !canEditPost(publication, viewing.post)}
            emailed={!!viewing.post.email}
            onChange={(next) =>
              run(
                async () => toPostRow(await updatePost(pub, viewing.post, next)),
                "Saved where this post goes.",
              )
            }
          />
          {viewing.post.sendEmail && !viewing.post.email && canPublish && (
            <CampaignAudiencePicker
              key={viewing.id + ":" + viewing.post.version}
              publicationId={pub}
              initial={audienceOf(viewing.post)}
              disabled={busy}
              onSave={(audience) =>
                run(async () => toPostRow(await updatePost(pub, viewing.post, audienceChanges(audience))), "Email audience saved.")
              }
            />
          )}
          {(viewing.post.sendEmail || viewing.post.email) && (
            <PostEmailStatus
              key={viewing.id}
              publicationId={pub}
              postId={viewing.id}
              emailed={!!viewing.post.email}
            />
          )}
          {can(publication, "publication.update") && (
            <div className={s.replyNote}>
              <MissingReplyNote
                publicationId={pub}
                sendEmail={viewing.post.sendEmail}
                emailed={!!viewing.post.email && viewing.post.email.state !== "scheduled"}
              />
            </div>
          )}
          {!canEditPost(publication, viewing.post) && (
            <p className={s.info}>
              This post has been {viewing.status === "Scheduled" ? "scheduled" : "published"}, so only a Member, an
              Admin or the Owner can change it.
            </p>
          )}
          {viewing.post.sendEmail && !viewing.post.email && canPublish && !useSegmentsApi && <p className={s.info}>This email audience is a sample saved in your browser. A post for sample segments can’t be sent.</p>}
          <p className={s.detailBody}>{viewing.excerpt || "No excerpt added yet."}</p>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <div className={s.previewActions}>
            {canPublish && viewing.canPublish && (
              <Button
                disabled={busy}
                onClick={() => void checkAndPublish(viewing)}
              >
                {viewing.status === "Published" ? "Publish changes" : "Publish"}
              </Button>
            )}
            {canPublish && viewing.status === "Published" && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(
                    async () => toPostRow(await unpublishPost(pub, viewing.post)),
                    "“" + viewing.title + "” is off your website.",
                  )
                }
              >
                Unpublish
              </Button>
            )}
            {!canPublish && canEditPost(publication, viewing.post) && !viewing.post.reviewRequestedAt && (
              <Button
                disabled={busy}
                onClick={() =>
                  run(
                    async () => toPostRow(await requestReview(pub, viewing.post)),
                    "Sent for review. A Member can publish it.",
                  )
                }
              >
                Send for review
              </Button>
            )}
            {canDeletePost(publication, viewing.post, me.id) && (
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
            )}
            <a className={s.button + " " + (canPublish && viewing.canSend ? s.secondary : s.primary)} href={postEditorHref(pub, viewing.id)}>
              Open in editor
              <Icon name="edit" size={14} />
            </a>
            {canPublish && (viewing.canSend || viewing.post.email?.state === "scheduled") && (
              <a className={s.button + " " + (viewing.canSend ? s.primary : s.secondary)} href={postSendHref(pub, viewing.id)}>
                {viewing.canSend ? "Send" : "Scheduled email"}
                <Icon name="mail" size={14} />
              </a>
            )}
          </div>
        </Modal>
      )}
      {sampleWarning && (
        <SampleContentDialog
          items={sampleWarning.items}
          emails={sampleWarning.emails}
          onGoTo={(target) => window.location.assign(postEditorHref(pub, sampleWarning.row.id, target))}
          onContinue={() => {
            setSampleWarning(null);
            void publish(sampleWarning.row);
          }}
          onClose={() => setSampleWarning(null)}
        />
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
