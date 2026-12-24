"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { can } from "@/dashboard/access";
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
import { MatchPanel, ReaderAvatar, SegmentEditor, usePreview } from "./segment-editor";
import { describeSegmentRules } from "./segment-rule-builder";
import { SegmentStart } from "./segment-start";
import { readySegments, suggestedSegments, type SegmentPreset } from "./segment-presets";
import {
  date,
  errorMessage,
  newSegmentPath,
  number,
  percent,
  segmentNoticeDuration,
  segmentPath,
  SegmentProblem,
  segmentTypes,
  useLoad,
} from "./segment-shared";
import { SubscriberImportDialog } from "./subscriber-transfers";
import { Badge, Button, Empty, Modal, Panel, Search } from "./ui";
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
  return can(publication, "subscribers.manage") ? (
    children
  ) : (
    <Panel>
      <Empty
        title="Segments require subscriber access"
        description="A Member, an Admin or the Owner can manage segments for this publication."
      />
    </Panel>
  );
}

function ReadySegment({ preset, open }: { preset: SegmentPreset; open: () => void }) {
  const { publication } = useDashboard();
  const { data } = usePreview(publication.id, preset.rules, true);
  return (
    <button className={`${css.preset} ${css.readyCard}`} type="button" onClick={open}>
      <span className={css.readyTop} aria-hidden="true">
        <span className={css.startIcon}><Icon name={preset.icon ?? "users"} size={17} /></span>
        <Icon name="arrow" size={16} />
      </span>
      <span className={css.readyTitle}>
        <strong>{preset.name}</strong>
        <b aria-label={data ? number(data.matches) + " readers" : "Count unavailable"}>
          {data ? number(data.matches) : "—"}
        </b>
      </span>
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

function segmentSavedNotice(segment: Segment, enabledUpdates = false) {
  const count = segment._count.members;
  return {
    path: segmentPath + "/" + segment.id,
    detail: `It has ${number(count)} ${count === 1 ? "reader" : "readers"} right now.` +
      (enabledUpdates ? " Automatic updates are on." : ""),
    dismissAfterMs: segmentNoticeDuration,
  };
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
        const notice = segmentSavedNotice(segment);
        notify("Segment saved", notice);
        refresh?.();
        router.push(notice.path + (segment.type === "MANUAL" ? "?import=1" : ""));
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
  const [emptyPromptOpen, setEmptyPromptOpen] = useState(false);
  const [importMethod, setImportMethod] = useState<"csv" | "paste">();
  const items = list.data?.[0];
  const empty = items?.length === 0;
  const total = list.data?.[1];
  const loading = !items && !list.error;
  const noReaders = total === 0;
  const createLabel = <><Icon name="plus" size={16} /> New segment</>;
  const newSegmentAction = noReaders || loading ? (
    <Button
      variant="primary"
      className={css.newSegmentButton}
      disabled={loading}
      aria-haspopup={noReaders ? "dialog" : undefined}
      onClick={() => setEmptyPromptOpen(true)}
    >
      {createLabel}
    </Button>
  ) : (
    <Link className={`${s.button} ${s.primary} ${css.newSegmentButton}`} href={newSegmentPath}>
      {createLabel}
    </Link>
  );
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
      <SegmentNotice path={segmentPath} />
      {total !== undefined && total !== 0 && (
        <section className={css.readySection} aria-labelledby="ready-segments-heading">
          <div className={css.bar}>
            <div>
              <h2 id="ready-segments-heading">Ready to use</h2>
              <p className={s.muted}>We keep these up to date for you</p>
            </div>
          </div>
          <div className={css.ready}>
            {readySegments.map((item) => (
              <ReadySegment key={item.name} preset={item} open={() => setPreset(item)} />
            ))}
          </div>
        </section>
      )}
      <Panel className={empty
        ? `${css.emptyList}${noReaders ? ` ${css.emptyAudienceList}` : ""}`
        : `${css.surface} ${css.recordsPanel}`}>
        {!empty && (
          <div className={css.bar}>
            <div>
              <h2>Your segments</h2>
              <p className={s.muted}>
                Groups of readers you made.
                {!useSegmentsApi && <span className={css.sampleNote}> Sample data</span>}
              </p>
            </div>
            <div className={css.listActions}>
              {!!items?.length && (
                <Search value={search} onChange={setSearch} placeholder="Search segments" />
              )}
              {newSegmentAction}
            </div>
          </div>
        )}
        <SegmentProblem error={list.error} retry={list.refresh} />
        {loading && (
          <p role="status" className={s.muted}>
            Loading segments…
          </p>
        )}
        {empty && (
          <>
            <Image
              src="/images/empty-segments-screen-img.png"
              alt=""
              width={330}
              height={252}
              unoptimized
            />
            <h2>Make your first segment</h2>
            <p>Put readers into a group, then send them something made just for them.</p>
            {newSegmentAction}
          </>
        )}
        {!!items?.length && (
          <>
            <div className={css.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th className={css.identityColumn}>Segment</th>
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

      {noReaders && emptyPromptOpen && !importMethod && (
        <Modal
          title="Add readers first"
          className={`${css.segmentModal} ${css.emptyModal}`}
          onClose={() => setEmptyPromptOpen(false)}
        >
          <div className={css.emptyPrompt}>
            <Image
              className={css.emptyPromptImage}
              src="/images/empty-segments-screen-img.png"
              alt=""
              width={330}
              height={252}
              unoptimized
            />
            <h2>Add readers first</h2>
            <p>Once people subscribe, you can group them here by what they open and click.</p>
            <div className={css.emptyPromptActions}>
              <Button variant="primary" onClick={() => setImportMethod("csv")}>Import subscribers</Button>
              <Button onClick={() => setImportMethod("paste")}>Add subscriber</Button>
            </div>
            <Link
              className={`${s.button} ${css.emptyPromptContinue}`}
              href={newSegmentPath}
              onClick={() => setEmptyPromptOpen(false)}
            >
              Add segment anyway
            </Link>
          </div>
        </Modal>
      )}
      {importMethod && (
        <SubscriberImportDialog
          publication={publication}
          initialMethod={importMethod}
          close={() => setImportMethod(undefined)}
          refresh={() => {
            setEmptyPromptOpen(false);
            list.refresh();
          }}
        />
      )}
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
  const { publication, notify, setHeading } = useDashboard();
  const router = useRouter();
  const load = useCallback(() => getSegment(publication.id, id), [publication.id, id]);
  const overview = useLoad(load);
  const loadTotal = useCallback(() => getSegmentReaderCount(publication.id), [publication.id]);
  const { data: total } = useLoad(loadTotal);
  const [editing, setEditing] = useState(false);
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
  const name = segment?.name;
  const path = segmentPath + "/" + id;
  const closeEditor = () => {
    setEditing(false);
    if (configure) router.replace(path);
  };
  useEffect(() => {
    if (!name) return;
    setHeading({ path, title: name });
    return () => setHeading(null);
  }, [path, name, setHeading]);
  const back = (
    <Link className={css.startBack} href={segmentPath}>
      <span><Icon name="arrow" size={17} /></span>
      Segments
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
  const ruleSummary = segment.rules && describeSegmentRules(segment.rules);
  return (
    <div className={`${css.screen} ${css.detail}`}>
      <SegmentProblem error={error || overview.error} />
      {editing || configure ? (
        <SegmentEditor
          key={segment.version}
          segment={segment}
          close={closeEditor}
          saved={(updated) => {
            const enabledUpdates = segment.type !== "DYNAMIC" && updated.type === "DYNAMIC";
            notify("Segment saved", segmentSavedNotice(updated, enabledUpdates));
            refresh();
            closeEditor();
          }}
        />
      ) : (
        <>
          <div className={`${css.bar} ${css.detailToolbar}`}>
            {back}
            <div className={s.actions}>
              <SegmentMenu
                segment={segment}
                select={setAction}
                recalculate={segment.type === "DYNAMIC" ? () => void refreshDynamic() : undefined}
                recalculating={busy}
              />
              <Button onClick={() => setAction("export")}>Export</Button>
              <Button onClick={() => setEditing(true)}>Edit</Button>
              {segment.type === "MANUAL" && (
                <Button onClick={() => setImportOpen(true)}>Add subscribers</Button>
              )}
              <Button variant="primary" onClick={() => setAction("email")}>
                Email this segment
              </Button>
            </div>
          </div>
          <SegmentNotice path={path} />
          <SegmentMetrics overview={overview.data} total={total} />
          <div className={css.segmentSummary}>
            <Icon name={segment.type === "DYNAMIC" ? "refresh" : "list"} size={19} />
            <div>
              <h3>{segment.description || ruleSummary || segmentTypes[segment.type]}</h3>
              <p>
                  {segment.type === "DYNAMIC"
                    ? "Updates automatically every day."
                    : segment.type === "STATIC"
                      ? "Fixed list. Membership changes when you run new rules."
                      : "Readers added through subscriber imports."}
                  {segment.calculatedAt && " Last updated " + date(segment.calculatedAt) + "."}
              </p>
            </div>
          </div>
          <ReaderList key={revision} id={id} />
        </>
      )}
      {importOpen && segment.type === "MANUAL" && (
        <SubscriberImportDialog
          publication={publication}
          segment={segment}
          close={() => {
            setImportOpen(false);
            if (importing) router.replace(path);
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

function SegmentNotice({ path }: { path: string }) {
  const { notification, dismiss } = useDashboard();
  if (notification?.path !== path) return null;
  return (
    <div className={css.segmentNotice} role="status" data-tone={notification.tone}>
      <Icon name="check" size={18} />
      <div><strong>{notification.message}</strong><p>{notification.detail}</p></div>
      <Button variant="ghost" aria-label="Dismiss notification" onClick={dismiss}><Icon name="close" size={16} /></Button>
    </div>
  );
}

function SegmentMetrics({ overview, total }: { overview: SegmentOverview; total?: number }) {
  const count = overview.segment._count.members;
  return (
    <div className={css.metrics}>
      {[
        {
          label: "Readers in this segment",
          value: number(count),
          note: total
            ? `${Math.round((count / total) * 100)}% of your ${number(total)} readers`
            : `${number(overview.active)} eligible for email`,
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
    <Panel className={`${css.surface} ${css.recordsPanel} ${css.readerPanel}`}>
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
                <th className={css.identityColumn}>Reader</th>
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
                    <div className={css.readerCell}>
                      <ReaderAvatar reader={reader} />
                      <div>
                        <strong>{reader.name || reader.email}</strong>
                        {reader.name && <span className={css.rowNote}>{reader.email}</span>}
                      </div>
                    </div>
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
                  <td>
                    <div className={css.readerTags}>
                      {reader.tags.length ? reader.tags.map((tag) => <span key={tag}>{tag}</span>) : "—"}
                    </div>
                  </td>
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
