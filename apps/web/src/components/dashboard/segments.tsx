"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, type ReactNode } from "react";
import { useDashboard } from "@/dashboard/store";
import {
  getSegment,
  getSegmentMembers,
  getSegmentReaderCount,
  listSegments,
  runSegmentAction,
  type Segment,
  type SegmentMember,
  type SegmentOverview,
} from "@/dashboard/segments-api";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { Icon } from "./icon";
import { SegmentAction, SegmentMenu, type SegmentActionName } from "./segment-actions";
import { MatchPanel, SegmentEditor, usePreview } from "./segment-editor";
import { SegmentStart } from "./segment-start";
import { readySegments, suggestedSegments, type SegmentPreset } from "./segment-presets";
import {
  date,
  errorMessage,
  newSegmentPath,
  number,
  percent,
  segmentPath,
  SegmentProblem,
  segmentTypes,
  useLoad,
} from "./segment-shared";
import { SubscriberImportDialog } from "./subscriber-transfers";
import { Badge, Button, Empty, Modal, Panel, Search, Tabs } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

const status: Record<SegmentMember["status"], string> = {
  ACTIVE: "Active",
  UNSUBSCRIBED: "Unsubscribed",
  BOUNCED: "Bounced",
  COMPLAINED: "Complained",
  SUPPRESSED: "Suppressed",
};

function Access({ children }: { children: ReactNode }) {
  const { publication } = useDashboard();
  return publication.role === "Owner" || publication.role === "Admin" ? (
    children
  ) : (
    <Panel>
      <Empty
        title="Segments require subscriber access"
        description="An owner or admin can manage segments for this publication."
      />
    </Panel>
  );
}

function ReadySegment({ preset, open }: { preset: SegmentPreset; open: () => void }) {
  const { publication } = useDashboard();
  const { data } = usePreview(publication.id, preset.rules, true);
  return (
    <button className={`${css.preset} ${css.readyCard}`} type="button" onClick={open}>
      <strong>{preset.name}</strong>
      <b aria-label={data ? number(data.matches) + " readers" : "Count unavailable"}>
        {data ? number(data.matches) : "—"}
      </b>
      <span>{preset.description}</span>
    </button>
  );
}

function PresetOverview({
  preset,
  close,
  copy,
}: {
  preset: SegmentPreset;
  close: () => void;
  copy: () => void;
}) {
  const { publication } = useDashboard();
  const preview = usePreview(publication.id, preset.rules, true);
  return (
    <Modal title={preset.name} onClose={close}>
      <p className={s.muted}>
        {preset.description}. Copy this segment to edit its rules or use it as an email audience.
      </p>
      <MatchPanel preview={preview} activity={preset.name !== "New readers"} />
      <div className={s.formActions}>
        <Button onClick={close}>Close</Button>
        <Button variant="primary" onClick={copy}>
          Copy segment
        </Button>
      </div>
    </Modal>
  );
}

export function SegmentsScreen() {
  return (
    <Access>
      <SegmentList />
    </Access>
  );
}

export function NewSegmentScreen({ start }: { start?: string | string[] }) {
  const preset = suggestedSegments.find(({ id }) => id === start);
  return (
    <Access>
      {preset || start === "scratch" ? (
        <CreateSegmentEditor key={preset?.id ?? "scratch"} preset={preset} />
      ) : (
        <SegmentStart />
      )}
    </Access>
  );
}

function CreateSegmentEditor({
  preset,
  close,
  refresh,
}: {
  preset?: SegmentPreset;
  close?: () => void;
  refresh?: () => void;
}) {
  const { notify } = useDashboard();
  const router = useRouter();

  return (
    <SegmentEditor
      preset={preset}
      close={close ?? (() => router.push(newSegmentPath))}
      saved={(segment) => {
        notify("Segment saved.");
        refresh?.();
        router.push(
          segmentPath + "/" + segment.id + (segment.type === "MANUAL" ? "?import=1" : ""),
        );
      }}
    />
  );
}

function SegmentList() {
  const { publication } = useDashboard();
  const load = useCallback(
    () => Promise.all([listSegments(publication.id), getSegmentReaderCount(publication.id)]),
    [publication.id],
  );
  const list = useLoad(load);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<SegmentPreset>();
  const [action, setAction] = useState<{ segment: Segment; action: SegmentActionName }>();
  const [preset, setPreset] = useState<SegmentPreset>();
  const items = list.data?.[0];
  const total = list.data?.[1];
  const visible = items?.filter(({ name, description }) =>
    (name + " " + description).toLowerCase().includes(search.trim().toLowerCase()),
  );
  if (editing)
    return (
      <CreateSegmentEditor
        preset={editing}
        close={() => setEditing(undefined)}
        refresh={list.refresh}
      />
    );

  return (
    <div className={`${css.screen} ${css.list}`}>
      {total !== undefined && total !== 0 && (
        <Panel className={`${css.surface} ${css.readySection}`}>
          <div className={css.bar}>
            <div>
              <h2>Ready to use</h2>
              <p className={s.muted}>We keep these up to date for you</p>
            </div>
          </div>
          <div className={css.ready}>
            {readySegments.map((item) => (
              <ReadySegment key={item.name} preset={item} open={() => setPreset(item)} />
            ))}
          </div>
        </Panel>
      )}
      <Panel className={css.surface}>
        <div className={css.bar}>
          <div>
            <h2>Your segments</h2>
            <p className={s.muted}>
              {useSegmentsApi
                ? "Groups of readers you made."
                : "Sample readers and segments stored in this browser."}
            </p>
          </div>
          <div className={css.listActions}>
            {!!items?.length && (
              <Search value={search} onChange={setSearch} placeholder="Search segments" />
            )}
            <Link className={`${s.button} ${s.primary}`} href={newSegmentPath}>
              <Icon name="plus" size={16} /> New segment
            </Link>
          </div>
        </div>
        <SegmentProblem error={list.error} retry={list.refresh} />
        {!items && !list.error && (
          <p role="status" className={s.muted}>
            Loading segments…
          </p>
        )}
        {items?.length === 0 && (
          <Empty
            title={total === 0 ? "Add readers first" : "Make your first segment"}
            description={
              total === 0
                ? "Once people subscribe, you can group them into segments. You can also import consenting readers into a Manual segment."
                : "Put readers into a group, then send them an email."
            }
          >
            {total === 0 && <Link href="/dashboard/subscribers">Go to subscribers</Link>}
          </Empty>
        )}
        {!!items?.length && (
          <>
            <div className={css.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Segment</th>
                    <th>Readers</th>
                    <th>Open rate</th>
                    <th>Last emailed</th>
                    <th>
                      <span className={css.srOnly}>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible?.map((segment) => (
                    <tr key={segment.id}>
                      <td>
                        <Link className={css.rowTitle} href={segmentPath + "/" + segment.id}>
                          {segment.name}
                        </Link>
                        {segment.type !== "DYNAMIC" && (
                          <Badge status={segmentTypes[segment.type]} />
                        )}
                        {segment.description && (
                          <span className={css.rowNote}>{segment.description}</span>
                        )}
                      </td>
                      <td>{number(segment._count.members)}</td>
                      <td>{percent(segment.openRate ?? null)}</td>
                      <td>{segment.lastEmailedAt ? date(segment.lastEmailedAt) : "—"}</td>
                      <td>
                        <div className={css.rowActions}>
                          <Button onClick={() => setAction({ segment, action: "email" })}>
                            Email
                          </Button>
                          <SegmentMenu
                            segment={segment}
                            row
                            select={(selected) => setAction({ segment, action: selected })}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {visible?.length === 0 && (
              <Empty title="No segments found" description="Try a different name or description." />
            )}
          </>
        )}
      </Panel>

      {preset && (
        <PresetOverview
          preset={preset}
          close={() => setPreset(undefined)}
          copy={() => {
            setEditing(preset);
            setPreset(undefined);
          }}
        />
      )}
      {action && (
        <SegmentAction {...action} close={() => setAction(undefined)} refresh={list.refresh} />
      )}
    </div>
  );
}

export function SegmentScreen({
  id,
  configure,
  importing,
}: {
  id: string;
  configure: boolean;
  importing: boolean;
}) {
  return (
    <Access>
      <SegmentDetail id={id} configure={configure} importing={importing} />
    </Access>
  );
}

function SegmentDetail({
  id,
  configure,
  importing,
}: {
  id: string;
  configure: boolean;
  importing: boolean;
}) {
  const { publication, notify } = useDashboard();
  const router = useRouter();
  const load = useCallback(() => getSegment(publication.id, id), [publication.id, id]);
  const overview = useLoad(load);
  const [tab, setTab] = useState(configure ? "configure" : "overview");
  const [importOpen, setImportOpen] = useState(importing);
  const [action, setAction] = useState<SegmentActionName>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = () => {
    overview.refresh();
    setRevision((value) => value + 1);
  };
  const segment = overview.data?.segment;
  const back = (
    <Link className={css.back} href={segmentPath}>
      ← Segments
    </Link>
  );

  async function refreshDynamic() {
    setBusy(true);
    setError("");
    try {
      await runSegmentAction(publication.id, id, "recalculate");
      notify("Segment recalculated.");
      refresh();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  if (!segment || !overview.data)
    return (
      <>
        {back}
        <SegmentProblem error={overview.error} retry={overview.refresh} />
        {!overview.error && <p role="status">Loading segment…</p>}
      </>
    );
  return (
    <div className={css.screen}>
      {back}
      <div className={css.bar}>
        <div>
          <h2>{segment.name}</h2>
          <Badge status={segmentTypes[segment.type]} />
        </div>
        <div className={s.actions}>
          <Button onClick={() => setTab("configure")}>
            Edit {segment.type === "MANUAL" ? "segment" : "rules"}
          </Button>
          {segment.type === "MANUAL" && (
            <Button onClick={() => setImportOpen(true)}>Add subscribers</Button>
          )}
          <Button onClick={() => setAction("export")}>Export</Button>
          <SegmentMenu segment={segment} select={setAction} />
          <Button variant="primary" onClick={() => setAction("email")}>
            Email this segment
          </Button>
        </div>
      </div>
      <Tabs
        label="Segment view"
        items={[
          { label: "Overview", value: "overview" },
          { label: "Configure", value: "configure" },
        ]}
        value={tab}
        onChange={setTab}
      />
      <SegmentProblem error={error || overview.error} />
      {tab === "configure" ? (
        <SegmentEditor
          key={segment.version}
          segment={segment}
          close={() => setTab("overview")}
          saved={(updated) => {
            notify(
              segment.type !== updated.type && updated.type === "DYNAMIC"
                ? "Updates are on."
                : "Changes saved.",
            );
            refresh();
            setTab("overview");
          }}
        />
      ) : (
        <>
          <SegmentMetrics overview={overview.data} />
          <Panel className={css.surface}>
            <div className={css.bar}>
              <div>
                {segment.description && <h3>{segment.description}</h3>}
                <p className={s.muted}>
                  {segment.type === "DYNAMIC"
                    ? "Updates automatically every day."
                    : segment.type === "STATIC"
                      ? "Fixed list. Membership changes when you run new rules."
                      : "Readers added through subscriber imports."}
                  {segment.calculatedAt && " Last updated " + date(segment.calculatedAt) + "."}
                </p>
              </div>
              {segment.type === "DYNAMIC" && (
                <Button disabled={busy} onClick={() => void refreshDynamic()}>
                  {busy ? "Recalculating…" : "Recalculate"}
                </Button>
              )}
            </div>
            <dl className={css.secondaryMetrics}>
              <div>
                <dt>Click-to-open rate</dt>
                <dd>{percent(overview.data.clickToOpenRate)}</dd>
              </div>
              <div>
                <dt>Unsubscribed</dt>
                <dd>{number(overview.data.unsubscribed)}</dd>
              </div>
            </dl>
          </Panel>
          <ReaderList key={revision} id={id} />
        </>
      )}
      {importOpen && segment.type === "MANUAL" && (
        <SubscriberImportDialog
          publication={publication}
          segment={segment}
          close={() => {
            setImportOpen(false);
            if (importing) router.replace(segmentPath + "/" + id);
          }}
          refresh={refresh}
        />
      )}
      {action && (
        <SegmentAction
          segment={segment}
          action={action}
          close={() => setAction(undefined)}
          refresh={refresh}
          removed={() => router.push(segmentPath)}
        />
      )}
    </div>
  );
}

function SegmentMetrics({ overview }: { overview: SegmentOverview }) {
  return (
    <div className={css.metrics}>
      {[
        {
          label: "Readers in this segment",
          value: number(overview.segment._count.members),
          note: number(overview.active) + " eligible for email",
        },
        { label: "Average open rate", value: percent(overview.openRate) },
        { label: "Average click rate", value: percent(overview.clickRate) },
      ].map(({ label, value, note }) => (
        <Panel className={css.card} key={label}>
          <h3>{label}</h3>
          <strong>{value}</strong>
          {note && <p className={s.muted}>{note}</p>}
        </Panel>
      ))}
    </div>
  );
}

function ReaderList({ id }: { id: string }) {
  const { publication } = useDashboard();
  const [query, setQuery] = useState("");
  const [after, setAfter] = useState<string>();
  const [pages, setPages] = useState<Array<string | undefined>>([]);
  const load = useCallback(
    () => getSegmentMembers(publication.id, id, query, after),
    [publication.id, id, query, after],
  );
  const page = useLoad(load);
  return (
    <Panel className={css.surface}>
      <div className={css.bar}>
        <h2>Readers</h2>
        <Search
          value={query}
          onChange={(text) => {
            setQuery(text);
            setAfter(undefined);
            setPages([]);
          }}
          placeholder="Search by name or email"
        />
      </div>
      <SegmentProblem error={page.error} retry={page.refresh} />
      {!page.data && !page.error && <p role="status">Loading readers…</p>}
      {page.data?.items.length === 0 && (
        <Empty
          title={query ? "No readers found" : "No readers in this segment"}
          description={
            query
              ? "Try a different name or email."
              : "Review your rules or import a list into a Manual segment."
          }
        />
      )}
      {!!page.data?.items.length && (
        <div className={css.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Reader</th>
                <th>Status</th>
                <th>Clicks</th>
                <th>Emails opened</th>
                <th>Last active</th>
                <th>Tags</th>
              </tr>
            </thead>
            <tbody>
              {page.data.items.map((reader) => (
                <tr key={reader.id}>
                  <td>
                    <strong>{reader.name || reader.email}</strong>
                    {reader.name && <span className={css.rowNote}>{reader.email}</span>}
                  </td>
                  <td>
                    <Badge status={status[reader.status]} />
                  </td>
                  <td>{reader.clicks ?? "—"}</td>
                  <td>
                    {reader.opens === null
                      ? "—"
                      : number(reader.opens) + " of " + number(reader.openSample)}
                  </td>
                  <td>{reader.lastActive ? date(reader.lastActive) : "—"}</td>
                  <td>{reader.tags.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(after || page.data?.next) && (
        <div className={s.actions}>
          <Button
            disabled={!after}
            onClick={() => {
              setAfter(pages.at(-1));
              setPages(pages.slice(0, -1));
            }}
          >
            Previous
          </Button>
          <Button
            disabled={!page.data?.next}
            onClick={() => {
              if (page.data?.next) {
                setPages([...pages, after]);
                setAfter(page.data.next);
              }
            }}
          >
            Next
          </Button>
        </div>
      )}
    </Panel>
  );
}
