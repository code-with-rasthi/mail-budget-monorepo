"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { previewSegment, saveSegment, type Segment, type SegmentPreview } from "@/dashboard/segments-api";
import { can } from "@/dashboard/access";
import { useDashboard } from "@/dashboard/store";
import { Icon } from "./icon";
import { SegmentAction } from "./segment-actions";
import { ReaderAvatar } from "./segment-editor";
import { presetCopyInput, presetReaderRules, type SegmentPreset } from "./segment-presets";
import {
  errorMessage,
  newSegmentPath,
  number,
  percent,
  presetSegmentPath,
  segmentNoticeDuration,
  segmentPath,
  SegmentNotice,
  SegmentProblem,
  useLoad,
} from "./segment-shared";
import { SubscriberExportDialog } from "./subscriber-transfers";
import { isSegmentNameConflict, nameTakenMessage } from "./segment-editor-model";
import { Button, Empty, Field, Modal, Panel, Search } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

const readerPageSize = 20;
type PresetAction = "export" | "email";

export function PresetOverview({ preset }: { preset: SegmentPreset }) {
  const { publication, setHeading, notify } = useDashboard();
  const publicationId = publication.id;
  const [action, setAction] = useState<PresetAction>();
  const [copy, setCopy] = useState<Segment>();
  const load = useCallback(
    () => previewSegment(publicationId, preset.rules, { limit: readerPageSize }),
    [publicationId, preset.rules],
  );
  const overview = useLoad(load);
  const path = presetSegmentPath(preset.id);
  const data = overview.data;
  const demoExport = !useSegmentsApi && action === "export";
  const close = () => {
    setAction(undefined);
    setCopy(undefined);
  };

  useEffect(() => {
    setHeading({ path, title: preset.name });
    return () => setHeading(null);
  }, [path, preset.name, setHeading]);

  return (
    <div className={`${css.screen} ${css.detail}`}>
      <div className={`${css.bar} ${css.detailToolbar}`}>
        <Link className={css.startBack} href={segmentPath}>
          <span><Icon name="arrow" size={17} /></span>
          Back to segments
        </Link>
        <div className={s.actions}>
          {can(publication, "subscribers.export") && (
            <Button disabled={!useSegmentsApi && !data} onClick={() => setAction("export")}>Export</Button>
          )}
          <Link className={`${s.button} ${s.secondary}`} href={newSegmentPath + "?copy=" + preset.id}>
            Copy and edit
          </Link>
          <Button variant="primary" onClick={() => setAction("email")}>Email this segment</Button>
        </div>
      </div>
      <SegmentNotice path={path} />
      <div className={css.segmentSummary}>
        <Icon name={preset.icon ?? "users"} size={19} />
        <div>
          <h3>{preset.description}</h3>
          <p>{useSegmentsApi ? "Ready to use · Updates automatically" : "Ready to use · Sample data"}</p>
        </div>
      </div>
      <SegmentProblem error={overview.error} retry={overview.refresh} />
      {!data && !overview.error && <p role="status">Loading segment…</p>}
      {data && (
        <>
          <div className={`${css.metrics} ${css.presetMetrics}`}>
            <Panel className={css.card}>
              <h3>Readers in this segment</h3>
              <strong>{number(data.matches)}</strong>
            </Panel>
            <Panel className={css.card}>
              <h3>Share of your readers</h3>
              <strong>{percent(data.total ? 100 * data.matches / data.total : 0)}</strong>
              <p className={s.muted}>Of {number(data.total)} readers</p>
            </Panel>
          </div>
          <PresetReaders initial={data} preset={preset} publicationId={publicationId} />
        </>
      )}
      {demoExport ? data && (
        <SubscriberExportDialog
          publication={publication}
          filters={{ segmentId: preset.id }}
          segment={{ name: preset.name, count: data.matches }}
          canExportRecords={can(publication, "subscribers.exportRecords")}
          close={close}
          notify={(detail) => notify("Your file is ready", { publicationId, path, detail })}
        />
      ) : action && (copy ? (
        <SegmentAction segment={copy} action={action} close={close} refresh={() => undefined} />
      ) : (
        <SavePresetCopy preset={preset} action={action} close={close} saved={setCopy} />
      ))}
    </div>
  );
}

function SavePresetCopy({
  preset,
  action,
  close,
  saved,
}: {
  preset: SegmentPreset;
  action: PresetAction;
  close: () => void;
  saved: (copy: Segment) => void;
}) {
  const { publication: { id: publicationId }, notify } = useDashboard();
  const [name, setName] = useState(presetCopyInput(preset).name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = action === "export" ? "export these readers" : "email this segment";
  async function submit() {
    if (busy || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      const segment = await saveSegment(publicationId, presetCopyInput(preset, name.trim()));
      notify("Segment saved", {
        publicationId,
        path: segmentPath,
        detail: `${segment.name} uses the same rules as ${preset.name}.`,
        dismissAfterMs: segmentNoticeDuration,
      });
      saved(segment);
    } catch (reason) {
      setError(isSegmentNameConflict(reason) ? nameTakenMessage(name) : errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Save a copy to ${label}`} onClose={() => { if (!busy) close(); }}>
      <form className={css.dialog} onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}>
        <p>Your copy uses the same rules as <strong>{preset.name}</strong>.</p>
        <Field label="Copy name">
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required disabled={busy} />
        </Field>
        <SegmentProblem error={error} />
        <div className={s.formActions}>
          <Button disabled={busy} onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
            {busy ? "Saving…" : "Save copy and continue"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PresetReaders({
  initial,
  preset,
  publicationId,
}: {
  initial: SegmentPreview;
  preset: SegmentPreset;
  publicationId: string;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  return (
    <Panel className={`${css.surface} ${css.recordsPanel} ${css.readerPanel}`}>
      <div className={css.bar}>
        <h2>Readers</h2>
        <Search
          value={search}
          onChange={(text) => setSearch(text.slice(0, 1000))}
          placeholder="Search by name or email"
        />
      </div>
      {search.trim() === query ? (
        <PresetReaderPages key={query} initial={initial} preset={preset} publicationId={publicationId} query={query} />
      ) : <p role="status">Loading readers…</p>}
    </Panel>
  );
}

function PresetReaderPages({
  initial,
  preset,
  publicationId,
  query,
}: {
  initial: SegmentPreview;
  preset: SegmentPreset;
  publicationId: string;
  query: string;
}) {
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const after = pages.at(-1);
  const load = useCallback(
    async () => ({
      after,
      preview: !query && !after
        ? initial
        : await previewSegment(publicationId, presetReaderRules(preset.rules, query), {
          after, limit: readerPageSize,
        }),
    }),
    [after, initial, preset.rules, publicationId, query],
  );
  const result = useLoad(load);
  const page = !query && !after ? initial : result.data?.after === after ? result.data?.preview : undefined;
  const next = page?.next;
  const error = page ? undefined : result.error;
  const noActivity = !query && preset.requiresActivity && initial.measured === 0;
  return (
    <>
      <SegmentProblem error={error} retry={result.refresh} />
      {!page && !error && <p role="status">Loading readers…</p>}
      {page?.sample.length === 0 && (
        <Empty
          title={query ? "No readers found" : noActivity ? "No activity yet" : "No readers match"}
          description={query
            ? "Try a different name or email."
            : noActivity
              ? "Engagement rules use the email activity recorded for this publication."
              : "Readers will appear as they match these rules."}
        />
      )}
      {!!page?.sample.length && (
        <div className={css.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th className={css.identityColumn}>Reader</th>
                <th>Clicks</th>
              </tr>
            </thead>
            <tbody>
              {page.sample.map((reader) => (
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
                  <td>{reader.clicks == null ? "—" : number(reader.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(after || next) && (
        <div className={s.actions}>
          <Button disabled={!after} onClick={() => setPages((current) => current.slice(0, -1))}>Previous</Button>
          <Button disabled={!next} onClick={() => {
            if (next) setPages((current) => [...current, next]);
          }}>Next</Button>
        </div>
      )}
    </>
  );
}
