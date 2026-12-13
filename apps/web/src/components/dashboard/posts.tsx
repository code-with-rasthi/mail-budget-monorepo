"use client";
import Link from "next/link";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { demoDate, formatDate, makeId, type Post, type PostStatus } from "@/dashboard/model";
import { Icon } from "./icon";
import { Badge, Button, ChannelIcons, Empty, Field, Modal, Pagination, Panel, Tabs } from "./ui";
import s from "./dashboard.module.css";
export function PostComposer({ post, onClose }: { post?: Post; onClose: () => void }) {
  const { publication, setState, notify, record } = useDashboard();
  const [status, setStatus] = useState<PostStatus>(post?.status ?? "Draft");
  const [error, setError] = useState("");
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const title = String(form.get("title") ?? "").trim();
    const excerpt = String(form.get("excerpt") ?? "").trim();
    const date = String(form.get("date") ?? demoDate);
    const channels = form.getAll("channels") as ("web" | "email")[];
    if (!title) return setError("Give your post a title before saving.");
    if (status === "Scheduled" && date <= demoDate)
      return setError("Choose a sample schedule date after December 9, 2026.");
    if (status !== "Draft" && !channels.length)
      return setError("Choose at least one channel for this sample status.");
    const updated: Post = {
      id: post?.id ?? makeId("post"),
      publicationId: publication.id,
      title,
      excerpt,
      status,
      audience: form.get("audience") as Post["audience"],
      date,
      opens: post?.opens ?? null,
      channels,
    };
    setState((st) => ({
      ...st,
      posts: post
        ? st.posts.map((p) =>
            p.id === post.id && p.publicationId === publication.id ? updated : p,
          )
        : [updated, ...st.posts],
    }));
    record((post ? "Updated" : "Created") + " the demo post “" + title + "”.");
    notify("Post saved in this demo. Nothing was published or sent.");
    onClose();
  }
  return (
    <Modal title={post ? "Edit post details" : "Create a new post"} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Post title">
          <input
            name="title"
            required
            maxLength={160}
            defaultValue={post?.title}
            placeholder="A story worth sharing"
          />
        </Field>
        <Field label="Excerpt">
          <textarea
            name="excerpt"
            maxLength={500}
            defaultValue={post?.excerpt}
            placeholder="Give readers a reason to open your story…"
          />
        </Field>
        <div className={s.fieldRow}>
          <Field label="Demo status">
            <select
              name="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as PostStatus)}
            >
              {["Draft", "Scheduled", "Published"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
          <Field label="Audience">
            <select name="audience" defaultValue={post?.audience ?? "Everyone"}>
              {["Everyone", "Paid only", "Free + paid preview"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={status === "Scheduled" ? "Sample schedule date" : "Date"}>
          <input
            type="date"
            name="date"
            required
            min={status === "Scheduled" ? "2026-12-10" : undefined}
            defaultValue={post?.date ?? (status === "Scheduled" ? "2026-12-10" : demoDate)}
          />
        </Field>
        <fieldset>
          <legend className={s.muted}>Channels</legend>
          <div className={s.actions} style={{ marginTop: 8 }}>
            <label className={s.checkLabel}>
              <input
                type="checkbox"
                name="channels"
                value="web"
                defaultChecked={post?.channels.includes("web") ?? true}
              />
              Website
            </label>
            <label className={s.checkLabel}>
              <input
                type="checkbox"
                name="channels"
                value="email"
                defaultChecked={post?.channels.includes("email") ?? true}
              />
              Email
            </label>
          </div>
        </fieldset>
        <p className={s.info}>
          This form edits sample metadata only. Published and Scheduled are demo statuses; no
          website publication, email or scheduled job is created.
        </p>
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div className={s.formActions}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save demo post
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function PostsScreen() {
  const { posts, publication, setState, notify, record } = useDashboard();
  const [tab, setTab] = useState("All");
  const [sort, setSort] = useState("default");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Post | "new" | null>(null);
  const [viewing, setViewing] = useState<Post | null>(null);
  const [removing, setRemoving] = useState<Post | null>(null);
  const filtered = posts.filter((p) => tab === "All" || p.status === tab);
  if (sort === "title") filtered.sort((a, b) => a.title.localeCompare(b.title));
  if (sort === "date") filtered.sort((a, b) => b.date.localeCompare(a.date));
  if (sort === "opens") filtered.sort((a, b) => (b.opens ?? -1) - (a.opens ?? -1));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 6)));
  function duplicate(post: Post) {
    setState((st) => ({
      ...st,
      posts: [
        {
          ...post,
          id: makeId("post"),
          title: post.title + " (copy)",
          status: "Draft",
          opens: null,
          channels: [],
          date: demoDate,
        },
        ...st.posts,
      ],
    }));
    setTab("Draft");
    setPage(1);
    notify("An independent draft copy was added to this demo.");
  }
  function remove() {
    if (!removing) return;
    setState((st) => ({
      ...st,
      posts: st.posts.filter((p) => p.id !== removing.id || p.publicationId !== publication.id),
    }));
    record("Removed the demo post “" + removing.title + "”.");
    setRemoving(null);
    notify("Post removed from this demo.");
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
            count: posts.filter((p) => v === "All" || p.status === v).length,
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
                    <th scope="col">Audience</th>
                    <th scope="col">Sent to</th>
                    <th scope="col" aria-sort={sort === "date" ? "descending" : "none"}>
                      <button onClick={() => setSort("date")}>
                        Date
                        {sort === "date" && <Icon name="down" size={12} />}
                      </button>
                    </th>
                    <th scope="col" aria-sort={sort === "opens" ? "descending" : "none"}>
                      <button onClick={() => setSort("opens")}>
                        Opens
                        {sort === "opens" && <Icon name="down" size={12} />}
                      </button>
                    </th>
                    <th scope="col">
                      <span className={s.srOnly}>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice((currentPage - 1) * 6, currentPage * 6).map((p) => (
                    <tr key={p.id}>
                      <td>
                        <div className={s.tableTitle + " " + s.postTitle} data-status={p.status}>
                          <button onClick={() => setViewing(p)}>{p.title}</button>
                          <small>
                            {p.status === "Draft"
                              ? "Not sent"
                              : "Issue #" +
                                String(posts.length - posts.indexOf(p)).padStart(2, "0")}
                          </small>
                        </div>
                      </td>
                      <td>
                        <Badge status={p.status} />
                      </td>
                      <td>{p.audience}</td>
                      <td>
                        <ChannelIcons channels={p.channels} />
                      </td>
                      <td>
                        {p.status === "Draft" ? "Edited " : ""}
                        {formatDate(p.date)}
                        {p.status === "Scheduled" && ", 7:30"}
                      </td>
                      <td>{p.opens === null ? "—" : p.opens.toFixed(1) + "%"}</td>
                      <td>
                        <button
                          className={s.editButton}
                          aria-label={"Edit " + p.title}
                          title="Edit details"
                          onClick={() => setEditing(p)}
                        >
                          <Icon name="edit" size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {filtered.length > 6 && (
              <Pagination page={currentPage} total={filtered.length} size={6} onChange={setPage} />
            )}
          </>
        ) : (
          <Empty
            title="A blank page, a fresh start"
            description="Create a demo post to start shaping your next edition."
          >
            <Button onClick={() => setTab("All")}>Reset filters</Button>
            <Button variant="primary" onClick={() => setEditing("new")}>
              Create post
            </Button>
          </Empty>
        )}
      </Panel>
      {editing && (
        <PostComposer
          key={editing === "new" ? "new" : editing.id}
          post={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {viewing && (
        <Modal title="Post details" onClose={() => setViewing(null)}>
          <Badge status={viewing.status} />
          <h2 className={s.detailTitle}>{viewing.title}</h2>
          <p className={s.muted}>{publication.name}</p>
          <dl className={s.detailMeta}>
            <div>
              <dt>Audience</dt>
              <dd>{viewing.audience}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{formatDate(viewing.date)}, 2026</dd>
            </div>
            <div>
              <dt>Channels</dt>
              <dd>
                <ChannelIcons channels={viewing.channels} />
              </dd>
            </div>
            <div>
              <dt>Open rate</dt>
              <dd>{viewing.opens === null ? "No data yet" : viewing.opens + "%"}</dd>
            </div>
          </dl>
          <p className={s.detailBody}>{viewing.excerpt || "No excerpt added yet."}</p>
          <p className={s.info}>
            This is a dashboard sample. It has no connected content-editor document. Opening the
            editor takes you to your existing independent library.
          </p>
          <div className={s.previewActions}>
            <Button
              onClick={() => {
                setEditing(viewing);
                setViewing(null);
              }}
            >
              Edit demo details
            </Button>
            <Button
              onClick={() => {
                duplicate(viewing);
                setViewing(null);
              }}
            >
              Duplicate as draft
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setRemoving(viewing);
                setViewing(null);
              }}
            >
              Remove
            </Button>
            <Link className={s.button + " " + s.primary} href="/content">
              Open content editor
              <Icon name="external" size={14} />
            </Link>
          </div>
        </Modal>
      )}
      {removing && (
        <Modal title="Remove demo post?" onClose={() => setRemoving(null)}>
          <p className={s.muted}>“{removing.title}” will be removed from this dashboard session.</p>
          <div className={s.formActions}>
            <Button onClick={() => setRemoving(null)}>Keep post</Button>
            <Button variant="danger" onClick={remove}>
              Remove post
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
