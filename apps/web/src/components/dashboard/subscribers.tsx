"use client";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { demoDate, formatDate, initials, makeId, type Subscriber } from "@/dashboard/model";
import { previewSubscriberImport, sampleImport } from "@/dashboard/operations";
import { Icon } from "./icon";
import {
  Badge,
  Button,
  DemoNote,
  Empty,
  Field,
  Modal,
  PageIntro,
  Pagination,
  Panel,
  Search,
  Tabs,
} from "./ui";
import s from "./dashboard.module.css";
function SubscriberForm({ subscriber, onClose }: { subscriber?: Subscriber; onClose: () => void }) {
  const { publication, subscribers, setState, notify, record } = useDashboard();
  const [error, setError] = useState("");
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name")).trim();
    const email = String(data.get("email")).trim().toLowerCase();
    if (!name) return setError("Please enter the reader’s name.");
    if (subscribers.some((s) => s.id !== subscriber?.id && s.email.toLowerCase() === email))
      return setError("This email already belongs to a subscriber in this publication.");
    const updated: Subscriber = {
      id: subscriber?.id ?? makeId("subscriber"),
      publicationId: publication.id,
      name,
      email,
      status: data.get("status") as Subscriber["status"],
      plan: data.get("plan") as Subscriber["plan"],
      joined: subscriber?.joined ?? demoDate,
      source: subscriber?.source ?? "Added in demo",
    };
    setState((st) => ({
      ...st,
      subscribers: subscriber
        ? st.subscribers.map((s) =>
            s.id === subscriber.id && s.publicationId === publication.id ? updated : s,
          )
        : [updated, ...st.subscribers],
    }));
    notify("Subscriber " + (subscriber ? "updated" : "added") + " in this demo.");
    record((subscriber ? "Updated " : "Added ") + name + " in the demo audience.");
    onClose();
  }
  return (
    <Modal title={subscriber ? "Edit subscriber" : "Add a subscriber"} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Full name">
          <input
            name="name"
            defaultValue={subscriber?.name}
            required
            maxLength={100}
            placeholder="Jamie Lee"
          />
        </Field>
        <Field label="Email address">
          <input
            type="email"
            name="email"
            defaultValue={subscriber?.email}
            required
            maxLength={200}
            placeholder="jamie@example.com"
          />
        </Field>
        <div className={s.fieldRow}>
          <Field label="Status">
            <select name="status" defaultValue={subscriber?.status ?? "Subscribed"}>
              {["Subscribed", "Pending", "Unsubscribed"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="Plan">
            <select name="plan" defaultValue={subscriber?.plan ?? "Free"}>
              <option>Free</option>
              <option>Paid</option>
            </select>
          </Field>
        </div>
        {!subscriber && (
          <label className={s.checkLabel}>
            <input type="checkbox" required />I have permission to add this reader to the sample
            audience.
          </label>
        )}
        {error && (
          <p role="alert" className={s.error}>
            {error}
          </p>
        )}
        <DemoNote>No confirmation or welcome email will be sent.</DemoNote>
        <div className={s.formActions}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save subscriber
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function SubscriberImport({ onClose }: { onClose: () => void }) {
  const { subscribers, publication, setState, notify, record } = useDashboard();
  const rows = previewSubscriberImport(sampleImport, subscribers);
  const ready = rows.filter((r) => r.result === "Ready");
  const [confirmed, setConfirmed] = useState(false);
  function commit() {
    if (!confirmed || !ready.length) return;
    const added: Subscriber[] = ready.map((r) => ({
      id: makeId("subscriber"),
      publicationId: publication.id,
      name: r.name,
      email: r.email,
      status: "Subscribed",
      plan: "Free",
      joined: demoDate,
      source: "Sample import",
    }));
    setState((st) => ({ ...st, subscribers: [...added, ...st.subscribers] }));
    record("Imported " + added.length + " sample subscribers.");
    notify(added.length + " sample subscribers imported. Duplicate and invalid rows were skipped.");
    onClose();
  }
  return (
    <Modal title="Preview a subscriber import" onClose={onClose} wide>
      <p className={s.muted}>
        Review this sample CSV before adding readers to {publication.name}. Duplicates and invalid
        addresses are skipped.
      </p>
      <div className={s.importPreview}>
        <Panel>
          <div className={s.tableScroll}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Validation</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    <td>{row.name}</td>
                    <td>{row.email}</td>
                    <td>
                      <Badge
                        status={
                          row.result === "Ready"
                            ? "Subscribed"
                            : row.result === "Invalid"
                              ? "Unsubscribed"
                              : "Pending"
                        }
                      >
                        {row.result}
                      </Badge>
                      <small style={{ display: "block", marginTop: 4 }}>{row.reason}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
      <p className={s.info} style={{ marginTop: 18 }}>
        {ready.length} ready · {rows.filter((r) => r.result === "Duplicate").length} duplicates ·{" "}
        {rows.filter((r) => r.result === "Invalid").length} invalid
      </p>
      <label className={s.checkLabel} style={{ marginTop: 18 }}>
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        I confirm this sample import has permission to subscribe these readers.
      </label>
      <div className={s.formActions}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!confirmed || !ready.length} onClick={commit}>
          Import {ready.length} sample readers
        </Button>
      </div>
      <DemoNote>
        This is a sample-data preview. CSV upload and background processing need a backend.
      </DemoNote>
    </Modal>
  );
}
export function SubscribersScreen() {
  const { subscribers, publication, setState, notify } = useDashboard();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("All");
  const [sort, setSort] = useState("default");
  const [plan, setPlan] = useState("All");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Subscriber | "new" | null>(null);
  const [viewing, setViewing] = useState<Subscriber | null>(null);
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<Subscriber | null>(null);
  const filtered = subscribers.filter(
    (s) =>
      (tab === "All" || s.status === tab) &&
      (plan === "All" || s.plan === plan) &&
      (s.name + " " + s.email).toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "joined") filtered.sort((a, b) => b.joined.localeCompare(a.joined));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 8)));
  return (
    <>
      <PageIntro description="Get to know the people on the other side of your stories.">
        <Button onClick={() => setImporting(true)}>
          <Icon name="upload" size={14} />
          Import sample data
        </Button>
        <Button variant="primary" onClick={() => setEditing("new")}>
          <Icon name="plus" size={14} />
          Add subscriber
        </Button>
      </PageIntro>
      <div className={s.summaryCards}>
        {[
          { label: "Total subscribers", value: subscribers.length, icon: "users" },
          {
            label: "Active subscribers",
            value: subscribers.filter((s) => s.status === "Subscribed").length,
            icon: "check",
          },
          {
            label: "Paid subscribers",
            value: subscribers.filter((s) => s.plan === "Paid" && s.status === "Subscribed").length,
            icon: "star",
          },
        ].map((m) => (
          <Panel className={s.summaryCard} key={m.label}>
            <div>
              <p>{m.label}</p>
              <strong>{m.value.toLocaleString("en-US")}</strong>
            </div>
            <span className={s.softIcon}>
              <Icon name={m.icon} />
            </span>
          </Panel>
        ))}
      </div>
      <div className={s.toolbar}>
        <Tabs
          items={["All", "Subscribed", "Pending", "Unsubscribed"].map((v) => ({
            label: v === "All" ? "All subscribers" : v,
            value: v,
          }))}
          value={tab}
          onChange={(v) => {
            setTab(v);
            setPage(1);
          }}
        />
        <Search
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
          placeholder="Search name or email"
        />
      </div>
      <div className={s.actions} style={{ marginBottom: 16 }}>
        <select
          className={s.select}
          aria-label="Filter subscriber plan"
          value={plan}
          onChange={(e) => {
            setPlan(e.target.value);
            setPage(1);
          }}
        >
          <option value="All">All plans</option>
          <option>Free</option>
          <option>Paid</option>
        </select>
        <select
          className={s.select}
          aria-label="Sort subscribers"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value);
            setPage(1);
          }}
        >
          <option value="default">Default order</option>
          <option value="name">Name: A–Z</option>
          <option value="joined">Newest subscribers</option>
        </select>
      </div>
      <Panel>
        {filtered.length ? (
          <>
            <div className={s.tableScroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Subscriber</th>
                    <th>Status</th>
                    <th>Plan</th>
                    <th>Joined</th>
                    <th>Source</th>
                    <th>
                      <span className={s.srOnly}>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice((currentPage - 1) * 8, currentPage * 8).map((reader) => (
                    <tr key={reader.id}>
                      <td>
                        <button className={s.contactButton} onClick={() => setViewing(reader)}>
                          <span className={s.contact}>
                            <span className={s.avatar}>{initials(reader.name)}</span>
                            <span>
                              <strong>{reader.name}</strong>
                              <small>{reader.email}</small>
                            </span>
                          </span>
                        </button>
                      </td>
                      <td>
                        <Badge status={reader.status} />
                      </td>
                      <td>
                        <Badge status={reader.plan} />
                      </td>
                      <td>{formatDate(reader.joined)}</td>
                      <td>{reader.source}</td>
                      <td>
                        <button className={s.tableAction} onClick={() => setEditing(reader)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={currentPage} total={filtered.length} size={8} onChange={setPage} />
          </>
        ) : (
          <Empty
            title="No subscribers found"
            description="Try another name or email, or clear your filters."
          >
            <Button
              onClick={() => {
                setQuery("");
                setTab("All");
                setPlan("All");
              }}
            >
              Clear filters
            </Button>
          </Empty>
        )}
      </Panel>
      <DemoNote>
        All addresses are sample data. Adding, editing and importing readers changes this demo
        session only.
      </DemoNote>
      {editing && (
        <SubscriberForm
          subscriber={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {importing && <SubscriberImport onClose={() => setImporting(false)} />}
      {viewing && (
        <Modal title="Subscriber details" onClose={() => setViewing(null)}>
          <div className={s.contact}>
            <span className={s.avatar} style={{ width: 48, height: 48 }}>
              {initials(viewing.name)}
            </span>
            <div>
              <h2>{viewing.name}</h2>
              <p className={s.muted}>{viewing.email}</p>
            </div>
          </div>
          <dl className={s.detailMeta}>
            <div>
              <dt>Status</dt>
              <dd>
                <Badge status={viewing.status} />
              </dd>
            </div>
            <div>
              <dt>Plan</dt>
              <dd>{viewing.plan}</dd>
            </div>
            <div>
              <dt>Joined</dt>
              <dd>{formatDate(viewing.joined)}, 2026</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>{viewing.source}</dd>
            </div>
          </dl>
          <p className={s.info}>
            This reader belongs to {publication.name}. Individual email activity and consent history
            will become available with backend integration.
          </p>
          <div className={s.previewActions}>
            <Button
              variant="danger"
              onClick={() => {
                setRemoving(viewing);
                setViewing(null);
              }}
            >
              Remove from demo
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setEditing(viewing);
                setViewing(null);
              }}
            >
              Edit subscriber
            </Button>
          </div>
        </Modal>
      )}
      {removing && (
        <Modal title="Remove sample subscriber?" onClose={() => setRemoving(null)}>
          <p className={s.muted}>
            {removing.name} will be removed from this demo audience. No email is sent.
          </p>
          <div className={s.formActions}>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                setState((st) => ({
                  ...st,
                  subscribers: st.subscribers.filter(
                    (r) => r.id !== removing.id || r.publicationId !== publication.id,
                  ),
                }));
                setRemoving(null);
                notify("Subscriber removed from this demo.");
              }}
            >
              Remove subscriber
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
