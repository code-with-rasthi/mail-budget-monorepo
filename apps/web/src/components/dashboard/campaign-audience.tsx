"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  audienceLabel,
  audienceRows,
  campaignTiers,
  missingAudienceSegments,
  needsWholeTierConfirmation,
  readerCount,
  sameCampaignAudience,
  type AudienceSegment,
  type CampaignAudience,
  type CampaignTier,
} from "@/dashboard/campaign-audience-model";
import { listAudienceSegments, previewCampaignAudience } from "@/dashboard/posts-api";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { Icon } from "./icon";
import { errorMessage, newSegmentPath, number, positionSegmentPopover, SegmentProblem, useLoad } from "./segment-shared";
import { Button } from "./ui";
import css from "./segment-email.module.css";
import s from "./dashboard.module.css";

type SaveAudience = (
  audience: CampaignAudience,
  updateTier: boolean,
  previous: CampaignAudience,
) => Promise<void | boolean>;
const lists = [
  ["emailIncludeSegments", "Include only these segments"],
  ["emailExcludeSegments", "Exclude these segments"],
] as const;

export function useCampaignAudiencePreview(publicationId: string, audience: CampaignAudience | null) {
  const key = audience && JSON.stringify(audience);
  const request = useMemo(() => ({ publicationId, key }), [publicationId, key]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ request: typeof request; attempt: number; count?: number; paused?: string; error?: string }>();
  useEffect(() => {
    if (!request.key) return;
    const selected = JSON.parse(request.key) as CampaignAudience;
    let current = true;
    const timer = window.setTimeout(() => {
      previewCampaignAudience(request.publicationId, selected)
        .then((preview: { count: number; paused?: string }) => { if (current) setResult({ request, attempt, ...preview }); })
        .catch((error: unknown) => { if (current) setResult({ request, attempt, error: errorMessage(error) }); });
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [request, attempt]);
  const data = result?.request === request && result.attempt === attempt ? result : undefined;
  return { count: data?.count, paused: data?.paused, error: data?.error, retry: () => setAttempt((value) => value + 1) };
}

function eligibleLabel(count: number) {
  return `${number(count)} eligible ${useSegmentsApi ? "" : "sample "}${count === 1 ? "reader" : "readers"}`;
}

export function CampaignAudiencePicker({
  publicationId,
  initial,
  disabled,
  onSave,
  onCancel,
  suppliedOptions,
  canCreateSegments,
}: {
  publicationId: string;
  initial: CampaignAudience;
  disabled?: boolean;
  onSave: SaveAudience;
  onCancel?: () => void;
  suppliedOptions?: ReturnType<typeof useLoad<AudienceSegment[]>>;
  canCreateSegments?: boolean;
}) {
  const [selection, setSelection] = useState(initial);
  const [expanded, setExpanded] = useState(
    initial.emailIncludeSegments.length + initial.emailExcludeSegments.length > 0,
  );
  const [confirmedWholeTier, setConfirmedWholeTier] = useState(false);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const tierGroup = useId();
  const provided = !!suppliedOptions;
  const loadOptions = useCallback(
    () => provided ? Promise.resolve([] as AudienceSegment[]) : listAudienceSegments(publicationId),
    [publicationId, provided],
  );
  const localOptions = useLoad(loadOptions);
  const options = suppliedOptions ?? localOptions;
  const targeted = selection.emailIncludeSegments.length + selection.emailExcludeSegments.length > 0;
  const missing = options.data ? missingAudienceSegments(selection, options.data) : [];
  const blocked = targeted && (!options.data || options.pending || !!options.error || missing.length > 0);
  const preview = useCampaignAudiencePreview(publicationId, blocked ? null : selection);
  const dirty = !sameCampaignAudience(selection, saved);
  const widening = needsWholeTierConfirmation(saved, selection);

  const refreshOptions = useRef(options.refresh);
  const awaitingSegment = useRef(false);
  useEffect(() => { refreshOptions.current = options.refresh; });
  useEffect(() => {
    // Back from making a segment in the other tab: offer it here.
    const returned = () => {
      if (!awaitingSegment.current) return;
      awaitingSegment.current = false;
      refreshOptions.current();
    };
    window.addEventListener("focus", returned);
    return () => window.removeEventListener("focus", returned);
  }, []);

  function toggle(field: (typeof lists)[number][0], id: string) {
    setConfirmedWholeTier(false);
    setSelection((current) => ({
      ...current,
      [field]: current[field].includes(id)
        ? current[field].filter((item) => item !== id)
        : [...current[field], id],
    }));
  }

  async function save() {
    if (busy || !dirty || blocked || preview.count === undefined || (widening && !confirmedWholeTier)) return;
    setBusy(true);
    setSaveError("");
    try {
      if ((await onSave(selection, selection.audience !== saved.audience, saved)) !== false) setSaved(selection);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className={css.audiencePicker} disabled={disabled || busy}>
      <legend>Email audience</legend>
      <p className={css.audienceStatus} role="status">
        {missing.length ? "Remove or replace unavailable selections to count recipients."
          : options.error && blocked ? "Recipient count unavailable"
            : preview.count !== undefined ? eligibleLabel(preview.count)
              : preview.error ? "Recipient count unavailable" : "Counting readers…"}
      </p>
      <SegmentProblem error={preview.error} retry={preview.retry} />
      <fieldset className={css.audienceOptions}>
        <legend>Subscription tier</legend>
        {(Object.keys(campaignTiers) as CampaignTier[]).map((tier) => (
          <label key={tier} className={css.audienceOption}>
            <input type="radio" name={tierGroup} checked={selection.audience === tier}
              onChange={() => {
                setConfirmedWholeTier(false);
                setSelection({ ...selection, audience: tier });
              }} />
            <span>{campaignTiers[tier]}</span>
          </label>
        ))}
      </fieldset>
      <Button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        Include and exclude segments <Icon name="down" size={13} />
      </Button>
      {expanded && (
        <>
          <SegmentProblem error={options.error} retry={options.refresh} />
          {!options.data && !options.error && <p role="status">Loading segments…</p>}
          {options.data?.length === 0 && <p>No saved segments.</p>}
          {lists.map(([field, title]) => {
            const selected = selection[field];
            const items = options.data ? audienceRows(options.data, initial[field]) : [];
            return (
              <fieldset className={css.audienceOptions} key={field}>
                <legend>{title}</legend>
                <div className={css.audienceRows}>
                  {items.map(({ id, name, members, unavailable }) => (
                    <label key={id} className={css.audienceOption} data-unavailable={unavailable}>
                      <input type="checkbox" checked={selected.includes(id)}
                        disabled={selected.length >= 20 && !selected.includes(id)}
                        onChange={() => toggle(field, id)} />
                      <span>{name}</span>
                      {members != null && <small>{number(members)}</small>}
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </>
      )}
      {canCreateSegments && (
        // A new tab, so changes to the email here are kept.
        <a className={css.newSegment} href={newSegmentPath + "?publication=" + encodeURIComponent(publicationId)}
          target="_blank" rel="noopener" onClick={() => {
            awaitingSegment.current = true;
            setExpanded(true);
          }}>
          <Icon name="plus" size={14} /> New segment<span className={css.srOnly}> (opens in a new tab)</span>
        </a>
      )}
      {widening && (
        <label className={css.audienceOption}>
          <input type="checkbox" checked={confirmedWholeTier}
            onChange={(event) => setConfirmedWholeTier(event.target.checked)} />
          <span>Use the whole selected tier after exclusions</span>
        </label>
      )}
      <SegmentProblem error={saveError} />
      {(dirty || onCancel) && (
        <div className={s.formActions}>
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
          <Button variant="primary" disabled={!dirty || blocked || preview.count === undefined || (widening && !confirmedWholeTier)}
            onClick={() => void save()}>
            {busy ? "Saving…" : "Save audience"}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/** Shared by every audience control of one post, so a pending or failed save shows in all of them. */
export function useCampaignAudience(publicationId: string | undefined, audience: CampaignAudience | null, onSave: SaveAudience, canCreateSegments = false) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const pendingSave = useRef(false);
  const segmentsOf = audience ? publicationId : undefined;
  const loadOptions = useCallback(
    () => segmentsOf ? listAudienceSegments(segmentsOf) : Promise.resolve([] as AudienceSegment[]),
    [segmentsOf],
  );
  const options = useLoad(loadOptions);
  const targeted = !!audience && audience.emailIncludeSegments.length + audience.emailExcludeSegments.length > 0;
  const missing = targeted && !options.pending && !!options.data && missingAudienceSegments(audience, options.data).length > 0;
  const namesReady = !targeted || (!options.pending && !!options.data && !missing);
  const preview = useCampaignAudiencePreview(publicationId ?? "", namesReady ? audience : null);

  async function save(selection: CampaignAudience, updateTier: boolean, previous: CampaignAudience) {
    if (pendingSave.current) return false;
    pendingSave.current = true;
    setSaving(true);
    setSaveError("");
    try {
      return await onSave(selection, updateTier, previous);
    } catch (reason) {
      setSaveError(errorMessage(reason));
      return false;
    } finally {
      pendingSave.current = false;
      setSaving(false);
    }
  }

  return {
    audience,
    options,
    /** Undefined until the names are known. */
    segments: options.pending && !options.data?.length ? undefined : options.data,
    sample: !useSegmentsApi,
    canCreateSegments,
    saving,
    saveError,
    missing,
    error: (targeted && !options.pending ? options.error : undefined) ?? preview.error,
    count: preview.count,
    paused: preview.paused,
    refresh: () => { options.refresh(); preview.retry(); },
    save,
    dismissError: () => setSaveError(""),
  };
}
export type CampaignAudienceState = ReturnType<typeof useCampaignAudience>;

export function CampaignAudienceControl({ publicationId, state, disabled, compact, iconClass }: {
  publicationId: string;
  state: CampaignAudienceState;
  disabled?: boolean;
  /** The send review layout: its own heading above a one-line value. */
  compact?: boolean;
  /** Shows only an icon button with this class, where there is no room for the value. */
  iconClass?: string;
}) {
  const { audience, options, saving, saveError, missing, error, count } = state;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = panel.current;
    if (!open || !element) return;
    const place = () => positionSegmentPopover(element, trigger.current, compact ? "start" : "end");
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    place();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open, compact]);
  if (!audience) return null;
  const { label, details } = audienceLabel(audience, state.segments);
  const status = saving ? "Saving audience…" : missing || error ? "Recipient count unavailable"
    : count === undefined ? "Counting readers…"
      : compact ? readerCount(count, !useSegmentsApi) : eligibleLabel(count);
  async function save(...change: Parameters<SaveAudience>) {
    const succeeded = await state.save(...change);
    if (succeeded !== false && panel.current?.matches(":popover-open")) panel.current.hidePopover();
    return succeeded;
  }

  return (
    <div className={iconClass ? undefined : css.audienceControl} data-compact={compact || undefined}>
      {!iconClass && <span>{compact ? "Who gets it" : "To"}</span>}
      <button type="button" ref={trigger} className={iconClass ?? css.audienceTrigger} popoverTarget={id}
        aria-haspopup="dialog" title={iconClass && "Who gets it"} disabled={disabled || saving} aria-label={`Change email audience: ${[label, status, details].filter(Boolean).join(", ")}`}>
        {iconClass ? <Icon name="users" size={18} /> : <>
          <span>
            <strong>{label}</strong>
            <small>{status}</small>
            {details && <small>{details}</small>}
          </span>
          <Icon name="down" size={14} />
        </>}
      </button>
      {!open && !iconClass && saveError && <div className={css.audienceControlError}><SegmentProblem error={saveError} /></div>}
      <div className={css.audiencePopover} id={id} ref={panel} popover="auto"
        onToggle={(event) => {
          const opened = event.newState === "open";
          if (opened && saving) {
            event.currentTarget.hidePopover();
            return;
          }
          setOpen(opened);
        }}>
        {open && (
          <>
            <SegmentProblem error={saveError} />
            <CampaignAudiencePicker publicationId={publicationId} initial={audience} disabled={disabled || saving}
              suppliedOptions={options} onSave={save} canCreateSegments={state.canCreateSegments}
              onCancel={() => { state.dismissError(); panel.current?.hidePopover(); }} />
          </>
        )}
      </div>
    </div>
  );
}
