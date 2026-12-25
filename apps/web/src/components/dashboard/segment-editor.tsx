"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { listAudienceSegments } from "@/dashboard/posts-api";
import { ApiError } from "@/lib/api";
import { useDashboard } from "@/dashboard/store";
import { useSegmentsApi } from "@/dashboard/segment-source";
import {
  getSegmentOptions,
  previewSegment,
  saveSegment,
  type Segment,
  type SegmentInput,
  type SegmentMember,
  type SegmentRules,
  type SegmentType,
  type SegmentPreview,
} from "@/dashboard/segments-api";
import { SegmentRuleBuilder } from "./segment-rule-builder";
import { describeSegmentRules, isActivityRule, rulesAreComplete, rulesState, smallerNumber } from "./segment-rule-language";
import {
  isSegmentNameConflict,
  nameAlreadyUsed,
  nameTakenMessage,
  normalizeSegmentName,
  segmentNameLimit,
} from "./segment-editor-model";
import { PostComposer } from "./posts";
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
import { Button, Field, Panel } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

const blankRules: SegmentRules = { match: "all", conditions: [], groups: [] };

export function usePreview(publicationId: string, rules: SegmentRules, enabled: boolean) {
  const signature = JSON.stringify(rules);
  const [retry, setRetry] = useState(0);
  const ready = enabled && rulesAreComplete(rules);
  const request = useMemo(() => ({ signature, publicationId, ready, retry }), [signature, publicationId, ready, retry]);
  const [result, setResult] = useState<{
    request: typeof request;
    data?: SegmentPreview;
    error?: string;
    invalid?: boolean;
  }>();
  useEffect(() => {
    if (!request.ready) return;
    let current = true;
    const timer = window.setTimeout(() => {
      previewSegment(request.publicationId, JSON.parse(request.signature) as SegmentRules)
        .then((data) => {
          if (current) setResult({ request, data });
        })
        .catch((error: unknown) => {
          if (current) setResult({
            request,
            error: errorMessage(error),
            invalid: error instanceof ApiError && error.status === 400,
          });
        });
    }, 500);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [request]);
  const visible = ready && result?.request === request ? result : undefined;
  return {
    ready,
    data: visible?.data,
    error: visible?.error,
    invalid: visible?.invalid,
    retry: () => setRetry((value) => value + 1),
  };
}

export function ReaderAvatar({ reader }: { reader: Pick<SegmentMember, "name" | "email" | "avatarUrl"> }) {
  const avatar = reader.avatarUrl?.trim();
  const [failed, setFailed] = useState<string>();
  const initials = reader.name?.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("")
    || reader.email.slice(0, 2);
  return (
    <span className={css.readerAvatar} aria-hidden="true">
      {avatar && avatar !== failed && /^https?:\/\//i.test(avatar) ? (
        <Image src={avatar} alt="" width={37} height={37} unoptimized
          referrerPolicy="no-referrer" onError={() => setFailed(avatar)} />
      ) : initials.toUpperCase()}
    </span>
  );
}

function MatchReaders({
  readers,
  showClicks,
}: {
  readers: SegmentPreview["sample"];
  showClicks: boolean;
}) {
  return (
    <ul className={css.matchPeople}>
      {readers.map((reader) => (
          <li key={reader.id}>
            <ReaderAvatar reader={reader} />
            <div className={css.readerIdentity}>
              <strong>{reader.name || reader.email}</strong>
              {reader.name && <small>{reader.email}</small>}
            </div>
            {showClicks && reader.clicks != null && (
              <small>
                {number(reader.clicks)} {reader.clicks === 1 ? "click" : "clicks"}
              </small>
            )}
          </li>
      ))}
    </ul>
  );
}

function AllMatchReaders({ rules, showClicks }: { rules: SegmentRules; showClicks: boolean }) {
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
      {page && <MatchReaders readers={page.sample} showClicks={showClicks} />}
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

function MatchPanel({
  preview,
  rules,
  reset,
  writePost,
}: {
  preview: ReturnType<typeof usePreview>;
  rules: SegmentRules;
  reset?: { value: number; apply: () => void };
  writePost: () => void;
}) {
  const { data, error, ready, retry } = preview;
  const [showAll, setShowAll] = useState(false);
  const conditions = [...rules.conditions, ...rules.groups.flatMap(({ conditions }) => conditions)];
  const activity = conditions.some(isActivityRule);
  const waiting = activity && data?.measured === 0 && data.matches === 0;
  const zero = data?.matches === 0 && !waiting;
  const share = data?.total ? (data.matches / data.total) * 100 : 0;
  const openRateOnly = conditions.length === 1 && conditions[0].field === "openRate";
  const showClicks = conditions.some(({ field }) => field === "clicks" || field === "postClicked" || field === "clickRate");
  const status = error ? "error" : waiting ? "waiting" : data ? (useSegmentsApi ? "live" : "sample") : null;

  return (
    <Panel className={css.match}>
      <div className={css.matchHeader}>
        <h2>Who matches</h2>
        {status && <span data-status={status}>
          {{ error: "Failed", waiting: "Waiting", live: "Live", sample: "Sample data" }[status]}
        </span>}
      </div>
      <p className={css.bigValue} role="status">
        {data && !waiting ? number(data.matches) : "—"} <small>{data?.matches === 1 ? "reader" : "readers"}</small>
      </p>
      {error ? (
        <div className={css.previewEmpty} role="alert">
          <span className={css.previewIllustration} data-tone="error"><Icon name="info" size={28} /></span>
          <h3>We could not count your readers</h3>
          <p>{error}</p>
          <Button onClick={retry}><Icon name="refresh" size={15} /> Retry</Button>
        </div>
      ) : waiting ? (
        <div className={css.previewEmpty}>
          <span className={css.previewIllustration}><Icon name="mail" size={28} /></span>
          <h3>Waiting for email activity</h3>
          <p>This preview fills in when readers receive and interact with your emails.</p>
          <Button onClick={writePost}>Write a post <Icon name="arrow" size={15} /></Button>
        </div>
      ) : data ? (
        <>
          <progress className={css.matchProgress} max={100} value={share}
            aria-label="Share of readers who match" />
          <p className={css.matchShare}>{percent(share)} of your {number(data.total)} readers</p>
          {openRateOnly && data.measured > 0 && (
            <p className={css.matchShare}>Open rate measured for {number(data.measured)} {data.measured === 1 ? "reader" : "readers"}.</p>
          )}
          {zero ? (
            <div className={css.previewEmpty}>
              <Image src="/images/empty-segments-screen-img.png" alt="" width={112} height={86} unoptimized />
              <h3>{reset ? "Try a smaller number" : "No readers match"}</h3>
              <p>{reset ? "A lower threshold may include more readers." : "You can save this segment or change a rule to reach more readers."}</p>
              {reset && <Button onClick={reset.apply}>Go back to {number(reset.value)}</Button>}
            </div>
          ) : (
            <>
              {showAll ? (
                <AllMatchReaders key={JSON.stringify(rules)} rules={rules} showClicks={showClicks} />
              ) : <MatchReaders readers={data.sample} showClicks={showClicks} />}
              {(data.next || showAll) && (
                <Button className={css.allReaders} variant="ghost" onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show sample" : "See all " + number(data.matches) + " readers"}
                </Button>
              )}
            </>
          )}
        </>
      ) : (
        <p role="status" className={s.muted}>{ready ? "Counting readers…" : {
          none: "Add a rule to see matching readers.",
          incomplete: "Finish your rule to see matching readers.",
          invalid: "Fix the rule marked in red to see matching readers.",
          ready: "",
        }[rulesState(rules)]}</p>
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
  const initialName = segment?.name ?? preset?.name ?? "";
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(segment?.description ?? "");
  const [type, setType] = useState<SegmentType>(segment?.type ?? "DYNAMIC");
  const baseline = segment?.rules ?? preset?.rules ?? blankRules;
  const [rules, setRules] = useState<SegmentRules>(baseline);
  const [nameTouched, setNameTouched] = useState(false);
  const [conflict, setConflict] = useState("");
  const [writing, setWriting] = useState(false);
  const [failure, setFailure] = useState<{ message: string; offline?: boolean; seen?: SegmentPreview }>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => getSegmentOptions(publication.id), [publication.id]);
  const options = useLoad(load);
  const loadNames = useCallback(() => listAudienceSegments(publication.id), [publication.id]);
  const names = useLoad(loadNames);
  const normalized = normalizeSegmentName(name);
  const duplicate = !!normalized && (conflict === normalized || nameAlreadyUsed(name, names.data ?? [], segment?.id));
  const showNameError = nameTouched || normalized === normalizeSegmentName(initialName);
  const nameError = showNameError && duplicate
    ? nameTakenMessage(name, [
        ...(names.data ?? []).filter(({ id }) => id !== segment?.id).map((item) => item.name),
        ...(conflict ? [conflict] : []),
      ])
    : undefined;
  const preview = usePreview(publication.id, rules, type !== "MANUAL");
  // A newer count means Publinn answers again, so an old “couldn’t reach” message is out of date.
  const reachedAgain = failure?.offline && preview.data && preview.data !== failure.seen;
  const ruleSummary = describeSegmentRules(rules);
  const reset = smallerNumber(rules, baseline);
  const canSave = !busy && !!normalized && !nameError && (type === "MANUAL" || (preview.ready && !preview.invalid));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNameTouched(true);
    if (!canSave || duplicate) return;
    setFailure(undefined);
    setBusy(true);
    try {
      const fields: SegmentInput = { name: name.trim(), description: description.trim() };
      if (!segment || type !== "MANUAL") fields.type = type;
      if (type !== "MANUAL") fields.rules = rules;
      const updated = segment
        ? await saveSegment(publication.id, { ...fields, version: segment.version }, segment.id)
        : await saveSegment(publication.id, fields);
      saved(updated);
    } catch (reason) {
      if (isSegmentNameConflict(reason)) setConflict(normalized);
      else setFailure({
        message: errorMessage(reason),
        offline: reason instanceof ApiError && reason.code === "network",
        seen: preview.data,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <form className={css.editor} onSubmit={(event) => void submit(event)}>
      <div className={css.startToolbar}>
        {segment ? (
          <Link className={css.startBack} href={segmentPath + "/" + segment.id}
            aria-label={`Back to ${segment.name}`}
            aria-disabled={busy || undefined}
            onNavigate={(event) => {
              event.preventDefault();
              if (!busy) close();
            }}
          >
            <span><Icon name="arrow" size={17} /></span>
            {segment.name}
          </Link>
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
            disabled={!canSave}
          >
            {busy ? "Saving…" : segment ? "Save changes" : "Save segment"}
          </Button>
        </div>
      </div>
      <SegmentProblem error={reachedAgain ? undefined : failure?.message} />
      <div className={type === "MANUAL" ? css.editorMain : css.editorColumns}>
        <div className={css.editorMain}>
          <Panel className={css.namePanel}>
            <fieldset className={s.plainFieldset} disabled={busy}>
              <Field label="Segment name" error={nameError}>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={() => setNameTouched(true)}
                  aria-invalid={!!nameError}
                  maxLength={segmentNameLimit}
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
                      placeholder={type !== "MANUAL" ? ruleSummary ?? undefined : undefined}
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
                  <SegmentRuleBuilder
                    heading={(
                      <div className={css.rulesHeading}>
                        <h3>Who should be in this segment?</h3>
                        <p>Change the words in the boxes. The number of readers updates as you go.</p>
                      </div>
                    )}
                    notice={<SegmentProblem error={options.error} retry={options.refresh} />}
                    rules={rules}
                    options={options.data}
                    onChange={setRules}
                  />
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
        {type !== "MANUAL" && <MatchPanel
          preview={preview}
          rules={rules}
          reset={reset && { value: reset.value, apply: () => setRules(reset.rules) }}
          writePost={() => setWriting(true)}
        />}
      </div>
    </form>
    {writing && <PostComposer onClose={() => setWriting(false)} />}
    </>
  );
}
