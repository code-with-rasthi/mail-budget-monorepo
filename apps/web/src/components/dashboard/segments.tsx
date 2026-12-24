"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useDashboard } from "@/dashboard/store";
import { ApiError } from "@/lib/api";
import {
  getSegment,
  getSegmentMembers,
  getSegmentReaderCount,
  listSegments,
  previewSegment,
  runSegmentAction,
  saveSegment,
  type Segment,
  type SegmentMember,
  type SegmentOverview,
} from "@/dashboard/segments-api";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { Icon } from "./icon";
import { SegmentAction, SegmentMenu, SegmentReaderActions, type SegmentActionName } from "./segment-actions";
import { ReaderAvatar, SegmentEditor } from "./segment-editor";
import { segmentDescription } from "./segment-editor-model";
import { readerTagHue, savedSegmentMessage, segmentActivityDate, updatesPatch } from "./segment-detail-model";
import { describeSegmentRules } from "./segment-rule-language";
import { SegmentStart } from "./segment-start";
import { presetCopyInput, readySegments, suggestedSegments, type SegmentPreset } from "./segment-presets";
import { PresetOverview } from "./segment-preset-overview";
import {
  date,
  errorMessage,
  newSegmentPath,
  number,
  percent,
  presetSegmentPath,
  segmentNoticeDuration,
  segmentPath,
  SegmentNotice,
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

function DelayedSkeleton({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 300);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? children : null;
}

function ReadySegment({ preset }: { preset: SegmentPreset }) {
  const { publication } = useDashboard();
  const load = useCallback(
    () => previewSegment(publication.id, preset.rules),
    [publication.id, preset.rules],
  );
  const { data, error } = useLoad(load);
  return (
    <Link className={`${css.preset} ${css.readyCard}`} href={presetSegmentPath(preset.id)}>
      <span className={css.readyTop} aria-hidden="true">
        <span className={css.startIcon}><Icon name={preset.icon ?? "users"} size={17} /></span>
        <Icon name="arrow" size={16} />
      </span>
      <span className={css.readyTitle}>
        <strong>{preset.name}</strong>
        <b aria-label={data ? number(data.matches) + " readers" : error ? "Count unavailable" : "Counting readers"}>
          {data ? number(data.matches) : error ? "—" : (
            <DelayedSkeleton><span className={css.skeleton} aria-hidden="true" /></DelayedSkeleton>
          )}
        </b>
      </span>
      <span>{preset.description}</span>
    </Link>
  );
}

function ReadySegmentSection({ loading }: { loading: boolean }) {
  return (
    <section className={css.readySection} aria-labelledby="ready-segments-heading">
      <div className={css.bar}>
        <div>
          <h2 id="ready-segments-heading">Ready to use</h2>
          <p className={s.muted}>We keep these up to date for you</p>
        </div>
      </div>
      <div className={css.ready}>
        {readySegments.map((preset) => loading ? (
          <div key={preset.id} aria-hidden="true" className={`${css.preset} ${css.readyCard} ${css.skeletonCard}`}>
            <span className={css.skeleton} />
            <span className={css.skeleton} />
            <span className={css.skeleton} />
          </div>
        ) : <ReadySegment key={preset.id} preset={preset} />)}
      </div>
    </section>
  );
}

export function SegmentsScreen() {
  const { publication } = useDashboard();
  return (
    <Access>
      <SegmentList key={publication.id} />
    </Access>
  );
}

export function PresetSegmentScreen({ preset }: { preset: SegmentPreset }) {
  const { publication } = useDashboard();
  return (
    <Access>
      <PresetOverview key={publication.id + "/" + preset.id} preset={preset} />
    </Access>
  );
}

export function NewSegmentScreen({
  start,
  copy,
}: {
  start?: string | string[];
  copy?: string | string[];
}) {
  const source = readySegments.find(({ id }) => id === copy);
  const preset = source
    ? { ...source, name: presetCopyInput(source).name }
    : suggestedSegments.find(({ id }) => id === start);
  return (
    <Access>
      {preset || start === "scratch" ? (
        <CreateSegmentEditor
          key={source ? "copy/" + source.id : preset?.id ?? "scratch"}
          preset={preset}
          backTo={source && presetSegmentPath(source.id)}
        />
      ) : (
        <SegmentStart />
      )}
    </Access>
  );
}

function segmentSavedNotice(publicationId: string, segment: Segment) {
  const count = segment._count.members;
  return {
    publicationId,
    path: segmentPath + "/" + segment.id,
    detail: `It has ${number(count)} ${count === 1 ? "reader" : "readers"} right now.` +
      (segment.type === "STATIC" ? " Its membership is fixed until you run new rules." : ""),
    dismissAfterMs: segmentNoticeDuration,
  };
}

function CreateSegmentEditor({
  preset,
  backTo,
}: {
  preset?: SegmentPreset;
  backTo?: string;
}) {
  const { publication: { id: publicationId }, notify } = useDashboard();
  const router = useRouter();

  return (
    <SegmentEditor
      preset={preset}
      createBack={backTo}
      close={() => router.push(backTo ?? newSegmentPath)}
      saved={(segment) => {
        const notice = segmentSavedNotice(publicationId, segment);
        notify(savedSegmentMessage(segment.type), notice);
        router.push(notice.path + (segment.type === "MANUAL" ? "?import=1" : ""));
      }}
    />
  );
}

function SegmentList() {
  const { publication, notify } = useDashboard();
  const load = useCallback(
    () => Promise.all([listSegments(publication.id), getSegmentReaderCount(publication.id)]),
    [publication.id],
  );
  const list = useLoad(load);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<{ segment: Segment; action: SegmentActionName }>();
  const pendingDuplicates = useRef(new Set<string>());
  const [duplicating, setDuplicating] = useState<string[]>([]);
  const [duplicateError, setDuplicateError] = useState("");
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
  const visible = items?.map((segment) => ({ segment, description: segmentDescription(segment) }))
    .filter(({ segment, description }) =>
      (segment.name + " " + (description ?? "")).toLowerCase().includes(search.trim().toLowerCase()),
    );
  async function duplicate(segment: Segment) {
    const publicationId = publication.id;
    if (pendingDuplicates.current.has(segment.id)) return;
    pendingDuplicates.current.add(segment.id);
    setDuplicating([...pendingDuplicates.current]);
    setDuplicateError("");
    try {
      const copy = await runSegmentAction(publicationId, segment.id, "duplicate");
      notify("Segment duplicated", {
        publicationId,
        path: segmentPath,
        detail: `${copy.name} is ready. You can change its name or rules any time.`,
        dismissAfterMs: segmentNoticeDuration,
      });
      list.refresh();
    } catch (reason) {
      setDuplicateError(`Could not duplicate ${segment.name}. ${errorMessage(reason)}`);
    } finally {
      pendingDuplicates.current.delete(segment.id);
      setDuplicating([...pendingDuplicates.current]);
    }
  }

  return (
    <div className={`${css.screen} ${css.list}`}>
      <SegmentNotice path={segmentPath} />
      {loading ? (
        <DelayedSkeleton><ReadySegmentSection loading /></DelayedSkeleton>
      ) : !!total && <ReadySegmentSection loading={false} />}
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
              {(loading || !!items?.length) && (
                <Search value={search} onChange={setSearch} placeholder="Search segments" disabled={loading} />
              )}
              {newSegmentAction}
            </div>
          </div>
        )}
        <SegmentProblem error={list.error} retry={list.refresh} />
        <SegmentProblem error={duplicateError} />
        {loading && (
          <>
            <p role="status" className={css.srOnly}>Loading segments…</p>
            <DelayedSkeleton><SegmentTable loading /></DelayedSkeleton>
          </>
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
            <SegmentTable>
              {visible?.map(({ segment, description }) => (
                <tr key={segment.id}>
                  <td>
                    <Link className={css.rowTitle} href={segmentPath + "/" + segment.id}>
                      {segment.name}
                    </Link>
                    {segment.type !== "DYNAMIC" && (
                      <Badge status={segmentTypes[segment.type]} />
                    )}
                    {description && (
                      <span className={css.rowNote}>{description}</span>
                    )}
                  </td>
                  <td>
                    {number(segment._count.members)}
                    <MonthlyReaderChange change={segment.monthlyChange} />
                  </td>
                  <td>{percent(segment.openRate ?? null)}</td>
                  <td>{segment.lastEmailedAt ? date(segment.lastEmailedAt) : "Never"}</td>
                  <td>
                    <div className={css.rowActions}>
                      <Button onClick={() => setAction({ segment, action: "email" })}>
                        Email
                      </Button>
                      <SegmentMenu
                        segment={segment}
                        row
                        duplicating={duplicating.includes(segment.id)}
                        select={(selected) => {
                          if (selected === "duplicate") void duplicate(segment);
                          else setAction({ segment, action: selected });
                        }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </SegmentTable>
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
      {action && (
        <SegmentAction {...action} close={() => setAction(undefined)} refresh={list.refresh} />
      )}
    </div>
  );
}

function SegmentTable({ children, loading = false }: { children?: ReactNode; loading?: boolean }) {
  return (
    <div className={css.tableWrap} aria-hidden={loading || undefined}>
      <table className={`${s.table} ${css.segmentTable}`}>
        <thead>
          <tr>
            <th className={css.identityColumn}>Segment</th>
            <th>Readers</th>
            <th>Open rate</th>
            <th className={css.lastEmailedColumn}>Last emailed</th>
            <th className={css.actionsColumn}><span className={css.srOnly}>Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {loading ? [0, 1, 2, 3].map((row) => (
            <tr key={row} className={css.skeletonRow}>
              {[0, 1, 2, 3, 4].map((column) => (
                <td key={column}><span className={css.skeleton} /></td>
              ))}
            </tr>
          )) : children}
        </tbody>
      </table>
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
      <SegmentDetail key={id} id={id} configure={configure} importing={importing} />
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
  const publicationId = publication.id;
  const router = useRouter();
  const load = useCallback(() => getSegment(publicationId, id), [publicationId, id]);
  const overview = useLoad(load);
  const loadTotal = useCallback(() => getSegmentReaderCount(publicationId), [publicationId]);
  const publicationTotal = useLoad(loadTotal);
  const [editing, setEditing] = useState(false);
  const [importOpen, setImportOpen] = useState(importing);
  const [action, setAction] = useState<SegmentActionName>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"updates" | "recalculate">();
  const [activatedVersion, setActivatedVersion] = useState<number>();
  const [revision, setRevision] = useState(0);
  const refresh = () => {
    overview.refresh();
    publicationTotal.refresh();
    setRevision((value) => value + 1);
  };
  const segment = overview.data?.segment;
  const name = segment?.name;
  const path = segmentPath + "/" + id;
  const editorOpen = editing || configure;
  const closeEditor = () => {
    setEditing(false);
    if (configure) router.replace(path);
  };
  useEffect(() => {
    if (!name) return;
    setHeading({ path, title: editorOpen ? "Edit Segment" : name });
    return () => setHeading(null);
  }, [path, name, editorOpen, setHeading]);
  const back = (
    <Link className={css.startBack} href={segmentPath}>
      <span><Icon name="arrow" size={17} /></span>
      Segments
    </Link>
  );

  async function refreshDynamic() {
    if (busy || overview.pending || overview.error) return;
    setBusy("recalculate");
    setError("");
    try {
      await runSegmentAction(publicationId, id, "recalculate");
      notify("Segment recalculated.", { publicationId });
      refresh();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(undefined);
    }
  }

  async function turnUpdatesOn() {
    if (!segment || busy || activatedVersion === segment.version || overview.pending || overview.error) return;
    const patch = updatesPatch(segment);
    if (!patch) return;
    setBusy("updates");
    setError("");
    try {
      const updated = await saveSegment(publicationId, patch, id);
      setActivatedVersion(segment.version);
      notify(savedSegmentMessage(updated.type, segment.type), segmentSavedNotice(publicationId, updated));
      refresh();
    } catch (reason) {
      setError(errorMessage(reason));
      if ((reason instanceof ApiError && reason.code === "version_conflict") ||
          (!useSegmentsApi && reason instanceof Error && reason.message === "The segment changed. Reopen it and try again.")) {
        refresh();
      }
    } finally {
      setBusy(undefined);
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
  const description = segmentDescription(segment);
  const updating = busy === "updates" || activatedVersion === segment.version;
  const stale = updating || !!busy || overview.pending || !!overview.error;
  const total = overview.pending || publicationTotal.pending ? undefined : publicationTotal.data;
  return (
    <div className={`${css.screen} ${css.detail}`}>
      <SegmentProblem error={error || overview.error} />
      {editorOpen ? (
        <SegmentEditor
          key={segment.version}
          segment={segment}
          close={closeEditor}
          saved={(updated) => {
            notify(savedSegmentMessage(updated.type, segment.type), segmentSavedNotice(publicationId, updated));
            refresh();
            closeEditor();
          }}
        />
      ) : (
        <>
          <div className={`${css.bar} ${css.detailToolbar}`}>
            {back}
            <div className={s.actions}>
              <SegmentMenu segment={segment} select={setAction} disabled={stale} />
              <Button disabled={stale} onClick={() => setAction("export")}>Export</Button>
              <Button disabled={stale} onClick={() => setEditing(true)}>Edit</Button>
              {segment.type === "MANUAL" && (
                <Button disabled={stale} onClick={() => setImportOpen(true)}>Add subscribers</Button>
              )}
              <Button variant="primary" disabled={stale} onClick={() => setAction("email")}>
                Email this segment
              </Button>
            </div>
          </div>
          <SegmentNotice path={path} />
          <SegmentMetrics overview={overview.data} total={total} />
          <div className={css.segmentSummary}>
            <Icon name={segment.type === "DYNAMIC" ? "refresh" : "list"} size={19} />
            <div>
              <h3>{ruleSummary || description || segmentTypes[segment.type]}</h3>
              {ruleSummary && description && description !== ruleSummary && <p>{description}</p>}
              <p>
                  {segment.type === "DYNAMIC"
                    ? "Updates automatically every day."
                    : segment.type === "STATIC"
                      ? "Fixed list. Membership changes when you run new rules."
                      : "Readers added through subscriber imports."}
                  {segment.calculatedAt && " Last updated " + date(segment.calculatedAt) + "."}
              </p>
            </div>
            {segment.type === "STATIC" && segment.rules && (
              <Button className={css.summaryAction} disabled={stale} onClick={() => void turnUpdatesOn()}>
                <Icon name="refresh" size={15} /> {updating ? "Turning updates on…" : "Turn updates on"}
              </Button>
            )}
            {segment.type === "DYNAMIC" && (
              <Button className={css.summaryAction} disabled={stale} onClick={() => void refreshDynamic()}>
                <Icon name="refresh" size={15} /> {busy === "recalculate" ? "Recalculating…" : "Recalculate"}
              </Button>
            )}
          </div>
          <ReaderList id={id} revision={revision}
            actions={<SegmentReaderActions select={setAction} disabled={stale} />}
          />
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
          stale={stale}
          close={() => setAction(undefined)}
          refresh={refresh}
          removed={() => router.push(segmentPath)}
        />
      )}
    </div>
  );
}

function MonthlyReaderChange({ change }: { change?: number | null }) {
  if (change == null) return null;
  return (
    <span className={css.monthlyChange} data-direction={Math.sign(change)}>
      {change > 0 ? "+" : ""}{number(change)} this month
    </span>
  );
}

function SegmentMetrics({ overview, total }: { overview: SegmentOverview; total?: number }) {
  const count = overview.segment._count.members;
  return (
    <div className={css.metrics}>
      <Panel className={css.card}>
        <h3>Readers in this segment</h3>
        <strong>{number(count)}</strong>
        <MonthlyReaderChange change={overview.segment.monthlyChange} />
        {total != null && total > 0 && (
          <p className={s.muted}>{percent((count / total) * 100)} of your {number(total)} readers</p>
        )}
      </Panel>
      <RateCard label="Average open rate" rate={overview.openRate} publicationRate={overview.allReaders?.openRate} />
      <RateCard label="Average click rate" rate={overview.clickRate} publicationRate={overview.allReaders?.clickRate} />
    </div>
  );
}

function RateCard({
  label,
  rate,
  publicationRate,
}: {
  label: string;
  rate: number | null;
  publicationRate?: number | null;
}) {
  return (
    <Panel className={css.card}>
      <h3>{label}</h3>
      <strong>{percent(rate)}</strong>
      {rate != null && publicationRate != null && (
        <p className={s.muted}>vs. {percent(publicationRate)} for all readers</p>
      )}
    </Panel>
  );
}

function ReaderList({ id, revision, actions }: { id: string; revision: number; actions: ReactNode }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  return (
    <Panel className={`${css.surface} ${css.recordsPanel} ${css.readerPanel}`}>
      <div className={css.bar}>
        <h2>Readers</h2>
        <div className={css.readerControls}>
          <Search value={search} onChange={(text) => setSearch(text.slice(0, 254))} placeholder="Search by name or email" />
          {actions}
        </div>
      </div>
      {search.trim() === query ? (
        <ReaderResults key={revision + "/" + query} id={id} query={query} />
      ) : <p role="status">Loading readers…</p>}
    </Panel>
  );
}

function ReaderResults({ id, query }: { id: string; query: string }) {
  const { publication } = useDashboard();
  const [after, setAfter] = useState<string>();
  const [pages, setPages] = useState<Array<string | undefined>>([]);
  const load = useCallback(
    async () => ({ after, result: await getSegmentMembers(publication.id, id, query, after) }),
    [publication.id, id, query, after],
  );
  const { data, error, refresh } = useLoad(load);
  const page = data?.after === after ? data?.result : undefined;
  return (
    <>
      <SegmentProblem error={error} retry={refresh} />
      {!page && !error && <p role="status">Loading readers…</p>}
      {page?.items.length === 0 && (
        <Empty
          title={query ? "No readers found" : "No readers in this segment"}
          description={
            query
              ? "Try a different name or email."
              : "Review your rules or import a list into a Manual segment."
          }
        />
      )}
      {!!page?.items.length && (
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
              {page.items.map((reader) => (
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
                  <td>
                    {reader.lastActive
                      ? <time dateTime={reader.lastActive} title={date(reader.lastActive)}>{segmentActivityDate(reader.lastActive)}</time>
                      : "—"}
                  </td>
                  <td>
                    <div className={css.readerTags}>
                      {reader.tags.length ? reader.tags.map((tag) => (
                        <span key={tag} style={{ "--tag-hue": readerTagHue(tag) } as CSSProperties}>{tag}</span>
                      )) : "—"}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(after || page?.next) && (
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
            disabled={!page?.next}
            onClick={() => {
              if (page?.next) {
                setPages([...pages, after]);
                setAfter(page.next);
              }
            }}
          >
            Next
          </Button>
        </div>
      )}
    </>
  );
}
