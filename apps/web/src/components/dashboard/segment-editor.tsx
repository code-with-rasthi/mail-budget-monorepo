"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useDashboard } from "@/dashboard/store";
import { useSegmentsApi } from "@/dashboard/segment-source";
import {
  getSegmentOptions,
  previewSegment,
  saveSegment,
  type Segment,
  type SegmentRules,
  type SegmentType,
  type SegmentPreview,
} from "@/dashboard/segments-api";
import { describeSegmentRules, SegmentRuleBuilder } from "./segment-rule-builder";
import { Icon } from "./icon";
import type { SegmentPreset } from "./segment-presets";
import {
  errorMessage,
  number,
  percent,
  segmentPath,
  SegmentProblem,
  useLoad,
} from "./segment-shared";
import { Button, Empty, Field, Panel } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

const blankRules: SegmentRules = { match: "all", conditions: [], groups: [] };
const scratchRules: SegmentRules = {
  ...blankRules,
  conditions: [{ field: "clicks", operator: "gte", value: 3, windowDays: 30 }],
};

export function usePreview(publicationId: string, rules: SegmentRules, enabled: boolean) {
  const signature = JSON.stringify(rules);
  const [result, setResult] = useState<{ key: string; data?: SegmentPreview; error?: string }>();
  const [retry, setRetry] = useState(0);
  const ready =
    enabled &&
    (rules.conditions.length > 0 || rules.groups.length > 0) &&
    rules.groups.every((group) => group.conditions.length > 0) &&
    [...rules.conditions, ...rules.groups.flatMap(({ conditions }) => conditions)].every(
      (rule) =>
        (rule.operator === "present" ||
          rule.operator === "missing" ||
          (rule.value !== undefined &&
            rule.value !== "" &&
            (!Array.isArray(rule.value) || rule.value.length > 0))) &&
        (rule.field !== "customField" || !!rule.reference),
    );
  useEffect(() => {
    if (!ready) return;
    let current = true;
    const timer = window.setTimeout(() => {
      previewSegment(publicationId, JSON.parse(signature) as SegmentRules)
        .then((data) => {
          if (current) setResult({ key: signature, data });
        })
        .catch((error: unknown) => {
          if (current) setResult({ key: signature, error: errorMessage(error) });
        });
    }, 500);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [signature, publicationId, ready, retry]);
  const visible = ready && result?.key === signature ? result : undefined;
  return {
    ready,
    data: visible?.data,
    error: visible?.error,
    retry: () => setRetry((value) => value + 1),
  };
}

export function ReaderAvatar({ reader }: { reader: Pick<SegmentPreview["sample"][number], "name" | "email"> }) {
  const initials = reader.name?.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("")
    || reader.email.slice(0, 2);
  return <span className={css.readerAvatar} aria-hidden="true">{initials.toUpperCase()}</span>;
}

function MatchReaders({ readers }: { readers: SegmentPreview["sample"] }) {
  return (
    <ul className={css.matchPeople}>
      {readers.map((reader) => (
          <li key={reader.id}>
            <ReaderAvatar reader={reader} />
            <div className={css.readerIdentity}>
              <strong>{reader.name || reader.email}</strong>
              {reader.name && <small>{reader.email}</small>}
            </div>
            {reader.clicks != null && (
              <small>
                {number(reader.clicks)} {reader.clicks === 1 ? "click" : "clicks"}
              </small>
            )}
          </li>
      ))}
    </ul>
  );
}

function AllMatchReaders({ rules }: { rules: SegmentRules }) {
  const { publication } = useDashboard();
  const [after, setAfter] = useState<string>();
  const [pages, setPages] = useState<(string | undefined)[]>([]);
  const load = useCallback(
    async () => ({
      after,
      result: await previewSegment(publication.id, rules, { after, limit: 20 }),
    }),
    [publication.id, rules, after],
  );
  const { data, error, refresh } = useLoad(load);
  const page = data && data.after === after ? data.result : undefined;
  return (
    <>
      <SegmentProblem error={error} retry={refresh} />
      {!page && !error && <p role="status">Loading readers…</p>}
      {page && <MatchReaders readers={page.sample} />}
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
              if (!page?.next) return;
              setPages([...pages, after]);
              setAfter(page.next);
            }}
          >
            Next
          </Button>
        </div>
      )}
    </>
  );
}

export function MatchPanel({
  preview,
  activity,
  rules,
}: {
  preview: ReturnType<typeof usePreview>;
  activity: boolean;
  rules?: SegmentRules;
}) {
  const { data, error, ready, retry } = preview;
  const [showAll, setShowAll] = useState(false);
  const share = data?.total ? (data.matches / data.total) * 100 : 0;
  return (
    <Panel className={css.match}>
      <div className={css.matchHeader}>
        <h2>Who matches</h2>
        <span>{useSegmentsApi ? "Live" : "Sample data"}</span>
      </div>
      {error ? (
        <>
          <p className={css.bigValue}>—</p>
          <h3>We could not count your readers</h3>
          <SegmentProblem error={error} retry={retry} />
        </>
      ) : data ? (
        <>
          <p className={css.bigValue} role="status">
            {number(data.matches)} <small>{data.matches === 1 ? "reader" : "readers"}</small>
          </p>
          <progress
            className={css.matchProgress}
            max={100}
            value={share}
            aria-label="Share of readers who match"
          />
          <p className={css.matchShare}>
            {percent(share)} of your {number(data.total)} readers
          </p>
          {data.matches ? (
            <>
              {rules && showAll ? (
                <AllMatchReaders key={JSON.stringify(rules)} rules={rules} />
              ) : (
                <MatchReaders readers={data.sample} />
              )}
              {rules && (data.next || showAll) && (
                <Button
                  className={css.allReaders}
                  variant="ghost"
                  onClick={() => setShowAll(!showAll)}
                >
                  {showAll ? "Show sample" : "See all " + number(data.matches) + " readers"}
                </Button>
              )}
            </>
          ) : activity && data.measured === 0 ? (
            <Empty
              title="No activity yet"
              description="Engagement rules use the email activity recorded for this publication."
            />
          ) : (
            <Empty
              title="No readers match"
              description="Try changing a rule to reach more readers."
            />
          )}
        </>
      ) : (
        <>
          <p className={css.bigValue}>
            — <small>readers</small>
          </p>
          <p role="status" className={s.muted}>
            {ready ? "Counting readers…" : "Add a rule to see matching readers."}
          </p>
        </>
      )}
    </Panel>
  );
}

export function SegmentEditor({
  segment,
  preset,
  close,
  saved,
  createBack = segmentPath,
}: {
  segment?: Segment;
  preset?: SegmentPreset;
  close: () => void;
  saved: (segment: Segment) => void;
  createBack?: string;
}) {
  const { publication } = useDashboard();
  const [name, setName] = useState(segment?.name ?? preset?.name ?? "");
  const [description, setDescription] = useState(segment?.description ?? preset?.description ?? "");
  const [type, setType] = useState<SegmentType>(segment?.type ?? "DYNAMIC");
  const [rules, setRules] = useState<SegmentRules>(segment ? (segment.rules ?? blankRules) : (preset?.rules ?? scratchRules));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => getSegmentOptions(publication.id), [publication.id]);
  const options = useLoad(load);
  const preview = usePreview(publication.id, rules, type !== "MANUAL");
  const ruleSummary = describeSegmentRules(rules);
  const activity = [
    ...rules.conditions,
    ...rules.groups.flatMap(({ conditions }) => conditions),
  ].some(({ field }) =>
    /Rate|post|^opens|^clicks|^lastOpened|delivered|bounce|complaints/.test(field),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (type !== "MANUAL" && !preview.ready)) return;
    setError("");
    setBusy(true);
    try {
      saved(
        await saveSegment(
          publication.id,
          {
            name,
            description,
            ...(segment && type === "MANUAL" ? {} : { type }),
            ...(type === "MANUAL" ? {} : { rules }),
            ...(segment ? { version: segment.version } : {}),
          },
          segment?.id,
        ),
      );
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={css.editor} onSubmit={(event) => void submit(event)}>
      <div className={css.startToolbar}>
        {segment ? (
          <h2>Edit segment</h2>
        ) : (
          <Link className={css.startBack} href={createBack}>
            <span>
              <Icon name="arrow" size={17} />
            </span>
            {createBack === segmentPath ? "Segments" : "Back"}
          </Link>
        )}
        <div className={s.actions}>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !name.trim() || (type !== "MANUAL" && !preview.ready)}
          >
            {busy ? "Saving…" : segment ? "Save changes" : "Save segment"}
          </Button>
        </div>
      </div>
      <SegmentProblem error={error} />
      <div className={type === "MANUAL" ? css.editorMain : css.editorColumns}>
        <div className={css.editorMain}>
          <Panel className={css.namePanel}>
            <fieldset className={s.plainFieldset} disabled={busy}>
              <Field label="Segment name">
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  placeholder="e.g., Frequent clickers"
                  required
                />
              </Field>
              <details className={css.segmentOptions}>
                <summary>Segment options</summary>
                <div>
                  <Field label="Description">
                    <textarea
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      maxLength={1000}
                      rows={2}
                    />
                  </Field>
                  {!segment && (
                    <Field label="Segment type">
                      <select
                        value={type}
                        onChange={(event) => setType(event.target.value as SegmentType)}
                      >
                        <option value="DYNAMIC">Dynamic</option>
                        <option value="STATIC">Static (Fixed list)</option>
                        <option value="MANUAL">Manual</option>
                      </select>
                    </Field>
                  )}
                </div>
              </details>
            </fieldset>
          </Panel>
          <Panel className={css.rulesPanel}>
            <fieldset className={css.builder} disabled={busy}>
              {type === "MANUAL" ? (
                <p className={s.muted}>
                  Save your segment, then upload a CSV or paste email addresses.
                </p>
              ) : (
                <>
                  <div className={css.rulesHeading}>
                    <h3>Who should be in this segment?</h3>
                    <p>Change the words in the boxes. The number on the right updates as you go.</p>
                  </div>
                  <SegmentProblem error={options.error} retry={options.refresh} />
                  <SegmentRuleBuilder rules={rules} options={options.data} onChange={setRules} />
                  <div className={css.update}>
                    {ruleSummary && <p className={css.ruleSummary}>{ruleSummary}</p>}
                    <label className={css.updateSwitch}>
                      <Icon name="refresh" size={18} />
                      <span className={css.switchCopy}>
                        <strong>Update automatically</strong>
                        <small>
                          {type === "DYNAMIC"
                            ? "On. Readers join and leave this segment on their own, every day."
                            : "Off. Save a fixed list of the readers who match today."}
                        </small>
                      </span>
                      <input
                        className={css.srOnly}
                        type="checkbox"
                        role="switch"
                        aria-label="Update automatically"
                        checked={type === "DYNAMIC"}
                        onChange={(event) => setType(event.target.checked ? "DYNAMIC" : "STATIC")}
                      />
                      <span className={css.switchTrack} aria-hidden="true" />
                    </label>
                  </div>
                </>
              )}
            </fieldset>
          </Panel>
        </div>
        {type !== "MANUAL" && <MatchPanel preview={preview} activity={activity} rules={rules} />}
      </div>
    </form>
  );
}
