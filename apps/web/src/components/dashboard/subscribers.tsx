"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { initials, type Publication } from "@/dashboard/model";
import { can } from "@/dashboard/access";
import { useDashboard } from "@/dashboard/store";
import {
  getSubscriberInterests,
  getUnsubscribeLink,
  listSubscribers,
  type PublicationSubscriber as Subscriber,
  type SubscriberPage,
} from "@/dashboard/subscribers-api";
import { Icon } from "./icon";
import { DashboardMetrics, useAudienceSummary } from "./overview";
import { SubscriberExportDialog, SubscriberImportDialog, SubscriberTransferHistory } from "./subscriber-transfers";
import { Badge, Button, Empty, Field, Modal, Pagination, Panel, Search, Tabs } from "./ui";
import s from "./dashboard.module.css";

const pageSize = 8;
type SubscriberPaging = { page: number; cursors: (string | undefined)[]; total?: number };
const firstPage: SubscriberPaging = { page: 1, cursors: [undefined] };
const statusLabels = {
  ACTIVE: "Active",
  UNSUBSCRIBED: "Unsubscribed",
  BOUNCED: "Bounced",
  COMPLAINED: "Complained",
  SUPPRESSED: "Suppressed",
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
  publicationId, tier, query, paging, onPageChange, onView, onReset, onExport,
}: {
  publicationId: string;
  tier?: Subscriber["tier"];
  query: string;
  paging: SubscriberPaging;
  onPageChange: (page: number, total: number, nextCursor: string | null) => void;
  onView: (reader: Subscriber) => void;
  onReset: () => void;
  onExport?: (ids: string[]) => void;
}) {
  const { page, total: knownTotal } = paging;
  const cursor = paging.cursors[page - 1];
  const includeTotal = knownTotal === undefined;
  const [result, setResult] = useState<SubscriberPage>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      listSubscribers(publicationId, { tier, query, limit: pageSize, cursor, includeTotal })
        .then((data) => { if (active) setResult(data); })
        .catch((err: Error) => { if (active) setError(err.message); });
    }, query ? 250 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [publicationId, tier, query, cursor, includeTotal]);

  if (error) return <Empty title="Subscribers couldn’t be loaded" description={error} />;
  if (!result) return (
    <div className={s.postsSkeleton} role="status">
      <span className={s.srOnly}>Loading subscribers…</span>
      {Array.from({ length: pageSize }, (_, index) => (
        <div key={index} aria-hidden="true">
          <span><i /><i /></span><i /><i /><i /><i /><i />
        </div>
      ))}
    </div>
  );
  if (page === 1 && result.items.length === 0) return (
    <div className={s.postsEmpty} aria-live="polite">
      <span aria-hidden="true"><Icon name={query || tier ? "search" : "users"} size={44} /></span>
      {query || tier ? (
        <>
          <h3>{query ? `No subscribers match “${query}”` : `No ${tier?.toLowerCase()} subscribers yet`}</h3>
          <p>Change your search or selected plan to find more subscribers.</p>
          <Button onClick={onReset}>{query ? "Clear search" : "Show all subscribers"}</Button>
        </>
      ) : (
        <>
          <h3>No subscribers yet</h3>
          <p>Readers who sign up on your published website will appear here.</p>
          <Link className={`${s.button} ${s.secondary}`} href="/dashboard/website">Manage website</Link>
        </>
      )}
    </div>
  );

  const total = result.total ?? knownTotal ?? 0;
  const pagination = (page > 1 || result.nextCursor) && (
    <Pagination
      page={page}
      total={total}
      size={pageSize}
      itemCount={result.items.length}
      hasNext={!!result.nextCursor}
      onChange={(next) => onPageChange(next, total, result.nextCursor)}
    />
  );
  if (result.items.length === 0) return (
    <>
      <Empty title="No subscribers on this page" description="Go back to see earlier results." />
      {pagination}
    </>
  );

  const allSelected = result.items.length > 0 && selected.length === result.items.length;
  return (
    <>
      {selected.length > 0 && (
        <div className={s.subscriberSelection}>
          <p role="status">{selected.length} selected</p>
          {onExport && <Button onClick={() => onExport(selected)}>Export selected</Button>}
          <Button onClick={() => setSelected([])}>Clear selection</Button>
        </div>
      )}
      <div className={s.tableScroll}>
        <table className={`${s.table} ${s.subscribersTable}`} role="table" aria-label="Subscribers">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col">
                <input
                  type="checkbox"
                  aria-label="Select subscribers on this page"
                  checked={allSelected}
                  ref={(input) => { if (input) input.indeterminate = selected.length > 0 && !allSelected; }}
                  onChange={(event) => setSelected(event.target.checked ? result.items.map(({ id }) => id) : [])}
                />
              </th>
              <th scope="col">Subscriber</th>
              <th scope="col">Plan</th>
              <th scope="col">Status</th>
              <th scope="col">Source</th>
              <th scope="col">Joined</th>
              <th scope="col">Opens (30D)</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {result.items.map((reader) => (
              <tr key={reader.id} role="row" data-selected={selected.includes(reader.id)}>
                <td role="cell">
                  <input
                    type="checkbox"
                    aria-label={`Select ${reader.name || reader.email}`}
                    checked={selected.includes(reader.id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected((previous) => checked ? [...previous, reader.id] : previous.filter((id) => id !== reader.id));
                    }}
                  />
                </td>
                <td role="cell">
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
                <td role="cell"><span className={s.postMobileLabel}>Plan</span>{tierLabels[reader.tier]}</td>
                <td role="cell"><Badge status={statusLabels[reader.status]} /></td>
                <td role="cell"><span className={s.postMobileLabel}>Source</span>{sourceLabels[reader.source]}</td>
                <td role="cell"><span className={s.postMobileLabel}>Joined</span>{joinedDate.format(new Date(reader.subscribedAt))}</td>
                <td role="cell"><span className={s.postMobileLabel}>Opens (30D)</span><span aria-label="Open activity unavailable">—</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pagination}
    </>
  );
}

function PublicationSubscribers({ publication }: { publication: Publication }) {
  const { notify } = useDashboard();
  const [tier, setTier] = useState<Subscriber["tier"]>();
  const [search, setSearch] = useState("");
  const [paging, setPaging] = useState(firstPage);
  const [attempt, setAttempt] = useState(0);
  const [viewing, setViewing] = useState<Subscriber>();
  const [transfer, setTransfer] = useState<{ kind: "import" | "export" | "history"; ids?: string[] }>();
  const canImport = can(publication, "subscribers.import");
  const canExport = can(publication, "subscribers.export");
  const query = search.trim();
  const { audience, retry } = useAudienceSummary(
    publication.id,
    publication.permissions?.includes("analytics.read") ?? true,
  );

  function refresh() {
    setPaging(firstPage);
    setAttempt((value) => value + 1);
    retry();
  }

  function changePage(page: number, total: number, nextCursor: string | null) {
    setPaging((previous) => ({
      page,
      total,
      cursors: page > previous.page && nextCursor
        ? [...previous.cursors.slice(0, previous.page), nextCursor]
        : previous.cursors,
    }));
  }

  return (
    <>
    <DashboardMetrics audience={audience} showSignupTrend />
    <Panel className={s.postsPanel}>
      <div className={`${s.panelToolbar} ${s.subscribersToolbar}`}>
        <Tabs
          items={plans}
          value={tier ?? ""}
          onChange={(value) => {
            setTier(value === "FREE" || value === "PAID" ? value : undefined);
            setPaging(firstPage);
          }}
        />
        <Search label="Search subscribers" placeholder="Search subscribers…" value={search} onChange={(value) => {
          setSearch(value.slice(0, 254));
          setPaging(firstPage);
        }} />
        <div className={s.actions}>
          <Button onClick={refresh}>Refresh</Button>
          {canImport && (
            <Button onClick={() => setTransfer({ kind: "history" })}>
              {canExport ? "Transfer history" : "Import history"}
            </Button>
          )}
          {canExport && <Button onClick={() => setTransfer({ kind: "export" })}>Export</Button>}
          {canImport && (
            <Button variant="primary" onClick={() => setTransfer({ kind: "import" })}>Import subscribers</Button>
          )}
        </div>
      </div>
      <SubscriberRows
        key={JSON.stringify([tier, query, paging.page, attempt])}
        publicationId={publication.id}
        tier={tier}
        query={query}
        paging={paging}
        onPageChange={changePage}
        onView={setViewing}
        onExport={canExport ? (ids) => setTransfer({ kind: "export", ids }) : undefined}
        onReset={() => {
          if (query) setSearch("");
          else setTier(undefined);
          setPaging(firstPage);
        }}
      />
      {viewing && (
        <SubscriberDetails
          key={viewing.id}
          reader={viewing}
          publicationId={publication.id}
          onClose={() => setViewing(undefined)}
        />
      )}
      {transfer?.kind === "import" && <SubscriberImportDialog publication={publication} close={() => setTransfer(undefined)} refresh={refresh} />}
      {transfer?.kind === "export" && <SubscriberExportDialog
        publication={publication}
        filters={{ tier, q: query || undefined, ids: transfer.ids }}
        canExportRecords={can(publication, "subscribers.exportRecords")}
        close={() => setTransfer(undefined)}
        notify={notify}
      />}
      {transfer?.kind === "history" && <SubscriberTransferHistory publication={publication} close={() => setTransfer(undefined)} />}
    </Panel>
    </>
  );
}

export function SubscribersScreen() {
  const { publication } = useDashboard();
  return <PublicationSubscribers key={publication.id} publication={publication} />;
}
