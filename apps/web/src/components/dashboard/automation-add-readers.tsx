"use client";

import { useCallback, useDeferredValue, useState } from "react";
import { sampleNote } from "@/dashboard/automation-source";
import { emailSteps, hoursBefore, plural } from "@/dashboard/automation-workflow";
import { addReaders, previewAddReaders, searchReaders, type AddReaders, type AutomationDetail, type ReaderChoice } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote, Choices, count } from "./automation-shared";
import { useOptions } from "./automation-state";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button, Field, type ToastMessage } from "./ui";
import css from "./automations.module.css";

export function AddReadersDialog({ automation, close, done }: { automation: AutomationDetail; close: () => void; done: (message: ToastMessage) => void }) {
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
  const { data: preview, error: previewError, pending } = useLoad(load);
  const ready = !pending && preview && preview.count > 0 ? preview : null;

  const { graph } = automation.live ?? automation;
  const first = emailSteps(graph)[0];
  const start = first && !hoursBefore(graph, first.id) ? "with Email 1 today" : "at the first step today";

  async function add() {
    if (!ready) return;
    setBusy(true);
    try {
      const added = await addReaders(publication.id, id, ready.choice);
      done({ title: (person && kind === "person" ? person.name + " is" : plural(added, "reader") + (added === 1 ? " is" : " are")) + " added", detail: `${added === 1 ? "This reader starts" : "They start"} ${start}.` + sampleNote });
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
    }
  }
  const skipped = !pending && preview?.skipped;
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
      {!!skipped && (
        <AutomationNote>
          {kind === "person" ? `${person?.name} is already inside.`
            : preview?.count ? `${count(skipped)} of them already got these emails. We skip those, so nobody gets it twice.` : "All of them already got these emails, so there is nobody to add."}
        </AutomationNote>
      )}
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
  const search = useDeferredValue(query.trim());
  const load = useCallback(() => searchReaders(publication.id, search), [publication.id, search]);
  const { data: found, error, pending } = useLoad(load);
  return (
    <div className={css.find}>
      <Field label="Name or email">
        <input type="search" autoFocus value={query} onChange={(event) => { setQuery(event.target.value); pick(null); }} />
      </Field>
      <SegmentProblem error={error} />
      {search && !pending && found && (found.length ? (
        <ul>
          {found.map((reader) => (
            <li key={reader.id}>
              <button type="button" aria-pressed={picked?.id === reader.id} onClick={() => pick(reader)}><strong>{reader.name}</strong><small>{reader.email}</small></button>
            </li>
          ))}
        </ul>
      ) : <p className={css.quiet} role="status">Nobody found. Check the spelling.</p>)}
    </div>
  );
}
