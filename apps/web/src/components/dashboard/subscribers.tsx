"use client";

import { useEffect, useState } from "react";
import { initials, type Publication } from "@/dashboard/model";
import { useDashboard } from "@/dashboard/store";
import {
  getSubscriberInterests,
  getUnsubscribeLink,
  listSubscribers,
  type PublicationSubscriber as Subscriber,
} from "@/dashboard/subscribers-api";
import { Badge, Button, Empty, Field, Modal, Pagination, Panel, Tabs } from "./ui";
import s from "./dashboard.module.css";

const pageSize = 8;
const statusLabels = {
  ACTIVE: "Active",
  UNSUBSCRIBED: "Unsubscribed",
  BOUNCED: "Bounced",
  COMPLAINED: "Complained",
};
const sourceLabels = {
  WEBSITE: "Website",
  IMPORT: "Import",
  MANUAL: "Manual",
  API: "API",
  REFERRAL: "Referral",
};
const tierLabels = { FREE: "Free", PAID: "Paid" };
const plans = [
  { label: "All", value: "" },
  { label: "Free", value: "FREE" },
  { label: "Paid", value: "PAID" },
];
const joinedDate = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric",
});

function downloadSubscribers(rows: Subscriber[], slug: string) {
  const cell = (value: string) => {
    const safe = /^[\t\r\n]|^\s*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csvRows = [
    ["Name", "Email", "Plan", "Status", "Source", "Joined"],
    ...rows.map((reader) => [
      reader.name ?? "", reader.email, tierLabels[reader.tier], statusLabels[reader.status],
      sourceLabels[reader.source], reader.subscribedAt,
    ]),
  ];
  const csv = csvRows.map((row) => row.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = slug + "-subscribers.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function SubscriberDetails({ reader, publicationId, onClose }: {
  reader: Subscriber;
  publicationId: string;
  onClose: () => void;
}) {
  const { notify } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [interests, setInterests] = useState<string[]>();
  const [interestsFailed, setInterestsFailed] = useState(false);

  useEffect(() => {
    let active = true;
    getSubscriberInterests(publicationId, reader.id).then(
      (result) => {
        if (active) setInterests(result.interests);
      },
      () => {
        if (active) setInterestsFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [publicationId, reader.id]);

  async function copyUnsubscribeLink() {
    setBusy(true);
    setError("");
    try {
      const { url } = await getUnsubscribeLink(publicationId, reader.id);
      try {
        await navigator.clipboard.writeText(url);
        notify("Unsubscribe link copied.");
      } catch {
        setLink(url);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn’t get the unsubscribe link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Subscriber details" onClose={onClose}>
      <div className={s.contact}>
        <span className={s.avatar}>{initials(reader.name || reader.email)}</span>
        <div>
          <h2>{reader.name || reader.email}</h2>
          {reader.name && <p className={s.muted}>{reader.email}</p>}
        </div>
      </div>
      <dl className={s.detailMeta}>
        <div><dt>Status</dt><dd><Badge status={statusLabels[reader.status]} /></dd></div>
        <div><dt>Plan</dt><dd>{tierLabels[reader.tier]}</dd></div>
        <div><dt>Source</dt><dd>{sourceLabels[reader.source]}</dd></div>
        <div><dt>Joined</dt><dd>{joinedDate.format(new Date(reader.subscribedAt))}</dd></div>
        <div className={s.detailInterests}>
          <dt>Interests</dt>
          <dd aria-live="polite">
            {interests?.length ? (
              <ul className={s.interestNames} role="list">
                {interests.map((name, index) => (
                  <li key={index}>{name}</li>
                ))}
              </ul>
            ) : (
              <span className={s.muted}>
                {interestsFailed
                  ? "Couldn’t load interests."
                  : interests
                    ? "No interests selected."
                    : "Loading interests…"}
              </span>
            )}
          </dd>
        </div>
      </dl>
      {link && <Field label="Unsubscribe link"><input readOnly value={link} onFocus={(event) => event.target.select()} /></Field>}
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.formActions}>
        <Button onClick={copyUnsubscribeLink} disabled={busy}>{busy ? "Getting link…" : "Copy unsubscribe link"}</Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

function SubscriberRows({
  publicationId, tier, page, onPageChange, onView,
}: {
  publicationId: string;
  tier?: Subscriber["tier"];
  page: number;
  onPageChange: (page: number) => void;
  onView: (reader: Subscriber) => void;
}) {
  const [result, setResult] = useState<{ items: Subscriber[]; total: number }>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listSubscribers(publicationId, { tier, limit: pageSize, offset: (page - 1) * pageSize })
      .then((data) => { if (active) setResult(data); })
      .catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [publicationId, tier, page]);

  if (error) return <Empty title="Subscribers couldn’t be loaded" description={error} />;
  if (!result) return <p className={s.pageStatus} role="status">Loading subscribers…</p>;
  if (!result.total) return (
    <Empty
      title={tier ? "No " + tierLabels[tier].toLowerCase() + " subscribers yet" : "No subscribers yet"}
      description="Readers who sign up on your published website will appear here."
    />
  );

  return (
    <>
      <div className={s.tableScroll}>
        <table className={s.table + " " + s.compactRows}>
          <thead>
            <tr>
              <th scope="col">Subscriber</th>
              <th scope="col">Plan</th>
              <th scope="col">Status</th>
              <th scope="col">Source</th>
              <th scope="col">Joined</th>
            </tr>
          </thead>
          <tbody>
            {result.items.map((reader) => (
              <tr key={reader.id}>
                <td>
                  <button className={s.contactButton} onClick={() => onView(reader)}>
                    <span className={s.contact}>
                      <span className={s.avatar} aria-hidden>{initials(reader.name || reader.email)}</span>
                      <span>
                        <strong>{reader.name || reader.email}</strong>
                        {reader.name && <small>{reader.email}</small>}
                      </span>
                    </span>
                  </button>
                </td>
                <td>{tierLabels[reader.tier]}</td>
                <td><Badge status={statusLabels[reader.status]} /></td>
                <td>{sourceLabels[reader.source]}</td>
                <td>{joinedDate.format(new Date(reader.subscribedAt))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.total > pageSize && (
        <Pagination page={page} total={result.total} size={pageSize} onChange={onPageChange} />
      )}
    </>
  );
}

function PublicationSubscribers({ publication }: { publication: Publication }) {
  const { notify } = useDashboard();
  const [tier, setTier] = useState<Subscriber["tier"]>();
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [viewing, setViewing] = useState<Subscriber>();
  const [exporting, setExporting] = useState(false);

  async function exportSubscribers() {
    setExporting(true);
    try {
      const rows: Subscriber[] = [];
      while (true) {
        const { total, items } = await listSubscribers(publication.id, {
          tier, offset: rows.length, limit: 100,
        });
        rows.push(...items);
        if (!items.length || rows.length >= total) break;
      }
      downloadSubscribers(rows, publication.slug);
      notify(rows.length.toLocaleString("en-US") + " subscribers exported.");
    } catch {
      notify("Couldn’t export subscribers. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <Panel>
      <div className={s.panelToolbar}>
        <Tabs
          items={plans}
          value={tier ?? ""}
          onChange={(value) => {
            setTier(value === "FREE" || value === "PAID" ? value : undefined);
            setPage(1);
          }}
        />
        <div className={s.actions}>
          <Button onClick={() => { setPage(1); setAttempt((value) => value + 1); }}>Refresh</Button>
          <Button onClick={exportSubscribers} disabled={exporting}>
            {exporting ? "Exporting…" : "Export"}
          </Button>
        </div>
      </div>
      <SubscriberRows
        key={JSON.stringify([tier, page, attempt])}
        publicationId={publication.id}
        tier={tier}
        page={page}
        onPageChange={setPage}
        onView={setViewing}
      />
      {viewing && (
        <SubscriberDetails
          key={viewing.id}
          reader={viewing}
          publicationId={publication.id}
          onClose={() => setViewing(undefined)}
        />
      )}
    </Panel>
  );
}

export function SubscribersScreen() {
  const { publication } = useDashboard();
  if (publication.permissions && !publication.permissions.includes("subscribers.manage")) {
    return <Empty title="Subscribers are restricted" description="Ask a publication owner or admin for access." />;
  }
  return <PublicationSubscribers key={publication.id} publication={publication} />;
}
