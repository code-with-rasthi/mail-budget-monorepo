"use client";

import { useCallback, useState } from "react";
import { needsNewPreview } from "@/dashboard/automation-live";
import { automationsConnected, sampleNote } from "@/dashboard/automation-source";
import { emailSteps, hoursBefore, plural } from "@/dashboard/automation-workflow";
import { issueText, skipReason } from "@/dashboard/automation-words";
import { addReaders, addSampleReaders, previewAddReaders, searchReaders, type AddReaders, type AutomationDetail, type ReaderChoice } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote, Choices, count } from "./automation-shared";
import { useOptions, useTyped } from "./automation-state";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button, Field, type ToastMessage } from "./ui";
import css from "./automations.module.css";

export function AddReadersDialog({ automation, close, done }: { automation: AutomationDetail; close: () => void; /** With the id to follow, or with what happened. */ done: (result: string | ToastMessage) => void }) {
  const { publication } = useDashboard();
  const { id } = automation;
  const [kind, setKind] = useState<"segment" | "person">("segment");
  const { data: segments, error: segmentsError } = useOptions("segments");
  const [segment, setSegment] = useState("");
  const [person, setPerson] = useState<ReaderChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const segmentId = segment || segments?.[0]?.id;
  const readerId = person?.id;

  const load = useCallback(async () => {
    const choice: AddReaders | null = kind === "person" ? (readerId ? { readerId } : null) : segmentId ? { segmentId } : null;
    return choice && { choice, ...(await previewAddReaders(publication.id, id, choice)) };
  }, [publication.id, id, kind, readerId, segmentId]);
  const { data: preview, error: previewError, pending, refresh } = useLoad(load);
  const ready = !pending && preview && preview.count > 0 ? preview : null;

  const { graph } = automation.live ?? automation;
  const first = emailSteps(graph)[0];
  // While it is being changed, nobody knows here what readers get first.
  const sure = automation.live || !automation.hasUnpublishedChanges;
  const start = sure && first && !hoursBefore(graph, first.id) ? "with Email 1 today" : "at the first step today";

  async function add() {
    if (!ready) return;
    setBusy(true);
    try {
      if (automationsConnected) return done(ready.selection ? await addReaders(publication.id, id, ready.selection) : "");
      const added = await addSampleReaders(publication.id, id, ready.choice);
      done({ title: (person && kind === "person" ? person.name + " is" : plural(added, "reader") + (added === 1 ? " is" : " are")) + " added", detail: `${added === 1 ? "This reader starts" : "They start"} ${start}.` + sampleNote });
    } catch (problem) {
      const changed = needsNewPreview(problem);
      if (changed) refresh();
      setError(changed ? "Something changed in the meantime. Look at the numbers again, then add them." : errorMessage(problem));
      setBusy(false);
    }
  }
  const shown = pending ? null : preview;
  return (
    <AutomationDialog title="Add readers" detail={`They start ${start}.`} close={close}>
      <Choices label="Who do you want to add?" value={kind} onChange={setKind} options={[
        { value: "segment", title: "A segment", detail: "One of your groups." },
        { value: "person", title: "One person", detail: "Search by name or email." },
      ]} />
      {kind === "person" ? <FindReader picked={person} pick={setPerson} /> : segments && !segments.length ? <p>You have no segments yet.</p> : (
        <Field label="Segment">
          <select value={segmentId ?? ""} disabled={!segments} onChange={(event) => setSegment(event.target.value)}>
            {segments?.map((item) => <option key={item.id} value={item.id}>{item.name}{item.count !== undefined && `, ${count(item.count)}`}</option>)}
          </select>
        </Field>
      )}
      {shown && (!shown.count || shown.skipped.length > 0) && (
        <AutomationNote>
          {!shown.skipped.length ? "Nobody is in this segment right now."
            : (shown.count ? "We skip some of them. " : "There is nobody to add. ") + shown.skipped.map(({ reason, count: number }) =>
              `${kind === "person" && person ? person.name : plural(number, "reader")}: ${skipReason(reason)}.`).join(" ")}
        </AutomationNote>
      )}
      {shown?.warnings.map((warning) => <AutomationNote key={warning.code + warning.stepId} tone="yellow">{issueText(graph, warning)}</AutomationNote>)}
      <SegmentProblem error={error || segmentsError || previewError} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy || !ready} onClick={() => void add()}>
          {busy ? "Adding…" : kind === "person" ? "Add " + (person?.name ?? "this person") : ready ? `Add ${plural(ready.count, "reader")}` : "Add readers"}
        </Button>
      </div>
    </AutomationDialog>
  );
}

function FindReader({ picked, pick }: { picked: ReaderChoice | null; pick: (reader: ReaderChoice | null) => void }) {
  const { publication } = useDashboard();
  const [query, setQuery] = useState("");
  const search = useTyped(query);
  const load = useCallback(() => searchReaders(publication.id, search), [publication.id, search]);
  const { data: found, error, pending } = useLoad(load);
  return (
    <div className={css.find}>
      <Field label="Name or email">
        <input type="search" autoFocus maxLength={254} value={query} onChange={(event) => { setQuery(event.target.value); pick(null); }} />
      </Field>
      <SegmentProblem error={error} />
      {search && !pending && found && (found.length ? (
        <ul>
          {found.map((reader) => (
            <li key={reader.id}>
              <button type="button" aria-pressed={picked?.id === reader.id} onClick={() => pick(reader)}><strong>{reader.name}</strong>{reader.name !== reader.email && <small>{reader.email}</small>}</button>
            </li>
          ))}
        </ul>
      ) : <p className={css.quiet} role="status">Nobody found. Check the spelling.</p>)}
    </div>
  );
}
