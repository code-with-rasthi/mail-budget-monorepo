"use client";

import { useEffect, useState } from "react";
import {
  archiveSegment, createSegment, editSegment, exportSegment, listSegments,
  metricLabels, operatorLabels, previewSegment, seedEngagement, segmentMembers,
  type Definition, type Metric, type Operator, type Preview, type Segment, type SegmentDraft, type Source,
} from "@/dashboard/engagement-api";
import { ApiError } from "@/lib/api";
import { Button, Field, Modal, Pagination, Panel } from "./ui";
import s from "./dashboard.module.css";
import styles from "./engagement-segments.module.css";

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const rates = new Set<Metric>(["openRate", "ctor", "verifiedCtor"]);
const presets: { name: string; rules: Definition["rules"] }[] = [
  { name: "Frequent clickers", rules: [{ metric: "clicks", operator: "gte", value: 2 }] },
  { name: "No recorded clicks", rules: [{ metric: "delivered", operator: "gte", value: 5 }, { metric: "clicks", operator: "eq", value: 0 }] },
  { name: "Delivery delays", rules: [{ metric: "deferrals", operator: "gte", value: 2 }] },
  { name: "Bounced readers", rules: [{ metric: "bounces", operator: "gte", value: 1 }] },
];
const starter = (source: Source): SegmentDraft => ({ name: "", source, definition: { days: 30, match: "all", rules: presets[0].rules } });
const labelFor = (source: Source) => source === "SIMULATED" ? "Simulated" : "Live";

export function EngagementSegments({ publication, notify }: {
  publication: { id: string; slug: string };
  notify: (message: string) => void;
}) {
  const [segments, setSegments] = useState<Segment[]>();
  const [simulation, setSimulation] = useState(false);
  const [hasTestActivity, setHasTestActivity] = useState(false);
  const [draft, setDraft] = useState(() => starter("LIVE"));
  const [selected, setSelected] = useState<Segment>();
  const [results, setResults] = useState<Preview>();
  const [page, setPage] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<{ message: string; signIn: boolean }>();
  const [archiving, setArchiving] = useState(false);

  const publicationId = publication.id;
  useEffect(() => {
    let active = true;
    listSegments(publicationId).then(({ items, canSimulate, hasTestActivity }) => {
      if (!active) return;
      setSegments(items);
      setSimulation(canSimulate);
      setHasTestActivity(hasTestActivity);
      setDraft(starter(canSimulate ? "SIMULATED" : "LIVE"));
    }).catch((reason: unknown) => {
      if (active) setError({ message: reason instanceof Error ? reason.message : "Couldn’t load engagement segments.", signIn: false });
    });
    return () => { active = false; };
  }, [publicationId]);

  async function run(action: string, operation: () => Promise<void>) {
    if (busy) return;
    setBusy(action);
    setError(undefined);
    try {
      await operation();
    } catch (reason) {
      setError({
        message: reason instanceof Error ? reason.message : "The request couldn’t finish. Try again.",
        signIn: reason instanceof ApiError && reason.code === "transfer_sign_in_required",
      });
    } finally {
      setBusy("");
    }
  }

  function newDraft(preset?: typeof presets[number]) {
    const next = starter(draft.source);
    if (preset) {
      next.name = preset.name;
      next.definition.rules = preset.rules;
    }
    setSelected(undefined);
    setDraft(next);
    setDirty(false);
    setError(undefined);
    setResults(undefined);
    setPage(1);
  }

  function change(changes: Partial<SegmentDraft>) {
    setDraft((current) => ({ ...current, ...changes }));
    setDirty(true);
    setResults(undefined);
    setPage(1);
  }

  function updateRule(index: number, changes: Partial<Definition["rules"][number]>) {
    change({ definition: { ...draft.definition,
      rules: draft.definition.rules.map((rule, i) => i === index ? { ...rule, ...changes } : rule) } });
  }

  async function showMembers(segment: Segment, nextPage: number) {
    const preview = await segmentMembers(publicationId, segment.id, nextPage);
    if (preview.version !== segment.version) throw new Error("This segment changed. Reload the page for the latest rules.");
    setResults(preview);
    setPage(nextPage);
  }

  const visibleMetrics = Array.from(new Set<Metric>([
    ...draft.definition.rules.map(({ metric }) => metric), "sends", "delivered", "opens", "clicks",
  ]));

  return <>
    {error && !archiving && <p className={s.error} role="alert">{error.message}{error.signIn && (
      <> <a href="/login?next=%2Fdashboard%2Fsubscribers" target="_blank" rel="noopener noreferrer">Sign in in a new tab</a> and retry.</>
    )}</p>}
    {!segments ? (!error && <p role="status">Loading segments…</p>) : (
      <div className={styles.layout}>
        <aside className={styles.column}>
          {simulation && <Panel className={s.plainFieldset + " " + styles.section + " " + styles.column}>
            <h2>Simulate engagement</h2>
            <p>Generate six issues for active .test subscribers. The sample includes recorded opens, clicks, bounces, and delays.</p>
            <p className={s.muted} role="status">{hasTestActivity
              ? "Test activity is available in this publication."
              : "No test activity yet. Generate it to preview matches from your imported test subscribers."}</p>
            <Button disabled={!!busy} onClick={() => void run("simulation", async () => {
              const report = await seedEngagement(publicationId);
              setHasTestActivity(true);
              notify(report.deliveries
                ? number.format(report.deliveries) + " test deliveries and " + number.format(report.events) + " events created."
                : "Test activity already exists for these subscribers.");
              if (draft.source === "SIMULATED") {
                if (selected && !dirty) await showMembers(selected, 1);
                else { setResults(await previewSegment(publicationId, draft)); setPage(1); }
              }
            })}>{busy === "simulation" ? "Generating…" : "Generate test activity"}</Button>
          </Panel>}
          <Panel className={styles.section + " " + styles.column}>
            <h2>Saved segments</h2>
            <Button disabled={!!busy} onClick={() => newDraft()}>New segment</Button>
            {segments.length === 0 && <p className={s.muted}>No saved segments yet.</p>}
            <ul className={styles.saved}>
              {segments.map((segment) => (
                <li key={segment.id}><Button disabled={!!busy} aria-pressed={selected?.id === segment.id}
                  onClick={() => void run("members", async () => {
                    setSelected(segment);
                    setDraft({ name: segment.name, definition: segment.definition, source: segment.source });
                    setDirty(false);
                    setResults(undefined);
                    await showMembers(segment, 1);
                  })}>{segment.name} <small>{labelFor(segment.source)}</small></Button></li>
              ))}
            </ul>
          </Panel>
        </aside>
        <div className={styles.column}>
          <Panel className={styles.section + " " + styles.column}>
            <h2>{selected ? "Edit segment" : "Create segment"}</h2>
            {draft.source === "SIMULATED"
              ? <p className={s.muted}>Simulated data. Your live email metrics use a separate dataset.</p>
              : <p className={s.muted}>Based on newsletters sent from now on. Results appear a few minutes after an email goes out.</p>}
            <div className={s.actions}>
              {presets.map((preset) => <Button key={preset.name} disabled={!!busy} onClick={() => newDraft(preset)}>{preset.name}</Button>)}
            </div>
            <fieldset className={s.plainFieldset + " " + styles.column} disabled={!!busy}>
              <div className={styles.controls}>
                <Field label="Segment name"><input maxLength={80} value={draft.name}
                  onChange={(event) => change({ name: event.target.value })} placeholder="Readers who clicked" /></Field>
                <Field label="Data source"><select value={draft.source} disabled={!!selected}
                  onChange={(event) => change({ source: event.target.value as Source })}>
                  <option value="LIVE">Live email</option>{simulation && <option value="SIMULATED">Simulated email</option>}
                </select></Field>
                <Field label="Messages sent in"><select value={draft.definition.days} onChange={(event) => change({
                  definition: { ...draft.definition, days: Number(event.target.value) as Definition["days"] },
                })}>{[7, 30, 90].map((days) => <option key={days} value={days}>Last {days} days</option>)}</select></Field>
                <Field label="Match"><select value={draft.definition.match} onChange={(event) => change({
                  definition: { ...draft.definition, match: event.target.value as Definition["match"] },
                })}><option value="all">All conditions</option><option value="any">Any condition</option></select></Field>
              </div>
              <div className={styles.rules}>
                {draft.definition.rules.map((rule, index) => <div key={index} className={styles.rule}>
                  <Field label={"Metric " + (index + 1)}><select value={rule.metric}
                    onChange={(event) => updateRule(index, { metric: event.target.value as Metric, value: 0 })}>
                    {Object.entries(metricLabels).map(([metric, label]) => <option value={metric} key={metric}>{label}</option>)}
                  </select></Field>
                  <Field label="Comparison"><select value={rule.operator}
                    onChange={(event) => updateRule(index, { operator: event.target.value as Operator })}>
                    {Object.entries(operatorLabels).map(([operator, label]) => <option value={operator} key={operator}>{label}</option>)}
                  </select></Field>
                  <Field label={rates.has(rule.metric) ? "Percent" : "Count"}><input type="number" min={0}
                    max={rates.has(rule.metric) ? 100 : 100000} step={rates.has(rule.metric) ? "any" : 1}
                    value={rule.value} onChange={(event) => updateRule(index, { value: Number(event.target.value) })} /></Field>
                  <Button disabled={draft.definition.rules.length === 1} aria-label={"Remove condition " + (index + 1)}
                    onClick={() => change({ definition: { ...draft.definition, rules: draft.definition.rules.filter((_, i) => i !== index) } })}>
                    Remove
                  </Button>
                </div>)}
              </div>
              <div className={s.actions}>
                <Button disabled={draft.definition.rules.length >= 8} onClick={() => change({ definition: {
                  ...draft.definition, rules: [...draft.definition.rules, { metric: "delivered", operator: "gte", value: 1 }],
                } })}>Add condition</Button>
                <Button onClick={() => void run("preview", async () => {
                  if (selected && !dirty) await showMembers(selected, 1);
                  else { setResults(await previewSegment(publicationId, draft)); setPage(1); }
                })}>{busy === "preview" ? "Calculating…" : "Preview matches"}</Button>
                <Button variant="primary" disabled={!draft.name.trim()} onClick={() => void run("save", async () => {
                  const segment = selected
                    ? await editSegment(publicationId, selected.id, draft, selected.version)
                    : await createSegment(publicationId, draft);
                  setSegments((items) => [segment, ...(items ?? []).filter(({ id }) => id !== segment.id)]);
                  setSelected(segment);
                  setDraft({ name: segment.name, source: segment.source, definition: segment.definition });
                  setDirty(false);
                  notify("Segment saved.");
                  await showMembers(segment, 1);
                })}>{busy === "save" ? "Saving…" : "Save segment"}</Button>
              </div>
            </fieldset>
          </Panel>
          {results && <Panel className={styles.section + " " + styles.column}>
            <h2>{draft.source === "SIMULATED" ? "Simulated matches" : "Live matches"}</h2>
            <dl className={styles.counts} aria-live="polite">
              <div><dt>Matching subscribers</dt><dd>{number.format(results.matched)}</dd></div>
              <div><dt>Active matches</dt><dd>{number.format(results.eligible)}</dd></div>
              <div><dt>Active free matches for export</dt><dd>{number.format(results.exportable)}</dd></div>
            </dl>
            <p className={s.muted}>Calculated {new Date(results.asOf).toLocaleString()}. A dash means there’s insufficient tracking data.</p>
            {results.items.length > 0 ? <div className={s.tableScroll}><table className={s.table}>
              <thead><tr><th scope="col">Subscriber</th><th scope="col">Status</th>
                {visibleMetrics.map((metric) => <th scope="col" key={metric}>{metricLabels[metric]}</th>)}</tr></thead>
              <tbody>{results.items.map((member) => <tr key={member.id}>
                <td><span className={styles.reader}><strong>{member.name || member.email}</strong>{member.name && <small>{member.email}</small>}</span></td>
                <td>{member.status.charAt(0) + member.status.slice(1).toLowerCase()}</td>
                {visibleMetrics.map((metric) => <td key={metric}>{member[metric] === null
                  ? "—" : number.format(member[metric]) + (rates.has(metric) ? "%" : "")}</td>)}
              </tr>)}</tbody>
            </table></div> : <p>{draft.source === "SIMULATED" && !hasTestActivity
              ? "Generate test activity to see which subscribers match these rules."
              : "No subscribers match these rules in this window."}</p>}
            {selected && !dirty && results.matched > results.pageSize && <Pagination page={page}
              total={results.matched} size={results.pageSize}
              onChange={(next) => void run("members", () => showMembers(selected, next))} />}
            {!selected && results.matched > results.pageSize && <p>Save the segment to page through all matches.</p>}
          </Panel>}
          {selected && <div className={s.actions}>
            <Button disabled={!!busy || dirty || !results?.exportable} onClick={() => void run("export", async () => {
              const result = await exportSegment(publicationId, selected.id, selected.version);
              const url = URL.createObjectURL(new Blob([result.csv], { type: "text/csv;charset=utf-8" }));
              const link = document.createElement("a");
              link.href = url;
              link.download = (selected.source === "SIMULATED" ? "test-" : "") + publication.slug + "-engagement.csv";
              link.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
              notify(number.format(result.count) + " subscribers exported." +
                (result.omitted ? " " + number.format(result.omitted) + " unsafe CSV addresses omitted." : ""));
            })}>{busy === "export" ? "Preparing…" : "Export eligible free matches"}</Button>
            <Button disabled={!!busy} onClick={() => { setError(undefined); setArchiving(true); }}>Archive segment</Button>
          </div>}
        </div>
      </div>
    )}
    {archiving && selected && <Modal title="Archive segment" onClose={() => { if (!busy) setArchiving(false); }}>
      <p>Archive <strong>{selected.name}</strong>? Subscribers and their engagement history will be kept.</p>
      {error && <p className={s.error} role="alert">{error.message}</p>}
      <div className={s.formActions}><Button disabled={!!busy} onClick={() => setArchiving(false)}>Cancel</Button>
        <Button variant="primary" disabled={!!busy} onClick={() => void run("archive", async () => {
          await archiveSegment(publicationId, selected.id, selected.version);
          setSegments((items) => items?.filter(({ id }) => id !== selected.id));
          setArchiving(false);
          newDraft();
          notify("Segment archived.");
        })}>Archive</Button></div>
    </Modal>}
  </>;
}
