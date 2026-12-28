"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  audienceLabel,
  audienceRows,
  campaignTiers,
  chooseCampaignAudience,
  MAX_CAMPAIGN_SEGMENTS,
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

function TierRow({ publicationId, selection, tier, choose }: {
  publicationId: string;
  selection: CampaignAudience;
  tier: CampaignTier;
  choose: (next: CampaignAudience) => void;
}) {
  const next = chooseCampaignAudience(selection, tier);
  const preview = useCampaignAudiencePreview(publicationId, next);
  const selected = sameCampaignAudience(selection, next);
  return (
    <button type="button" className={css.menuRow} aria-pressed={selected} onClick={() => choose(next)}>
      <Icon name={selected ? "check" : tier === "PAID" ? "wallet" : "users"} size={15} />
      {campaignTiers[tier]}
      <small>{preview.error ? "Unavailable" : preview.count === undefined ? "…" : number(preview.count)}</small>
    </button>
  );
}

export function CampaignAudiencePicker({
  publicationId,
  initial,
  disabled,
  onSave,
  onCancel,
  suppliedOptions,
  previousError,
  canCreateSegments,
}: {
  publicationId: string;
  initial: CampaignAudience;
  disabled?: boolean;
  onSave: SaveAudience;
  onCancel?: () => void;
  suppliedOptions?: ReturnType<typeof useLoad<AudienceSegment[]>>;
  previousError?: string;
  canCreateSegments?: boolean;
}) {
  const [selection, setSelection] = useState(initial);
  const [advanced, setAdvanced] = useState(!suppliedOptions);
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
  const dirty = !sameCampaignAudience(selection, saved);
  const preview = useCampaignAudiencePreview(publicationId, blocked || (!advanced && !dirty) ? null : selection);
  const included = selection.emailIncludeSegments;
  const rows = options.data ? audienceRows(options.data, initial.emailIncludeSegments) : [];
  const available = options.data?.map(({ id }) => id) ?? [];
  const allSelected = available.every((id) => included.includes(id));

  function choose(next: CampaignAudience) {
    setConfirmedWholeTier(false);
    setSelection(next);
  }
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
      <legend className={advanced ? undefined : css.srOnly}>Email audience</legend>
      {!advanced && <>
        <div>
          {(["EVERYONE", "PAID", "FREE"] as const).map((tier) => (
            <TierRow key={tier} publicationId={publicationId} tier={tier} selection={selection} choose={choose} />
          ))}
          <button type="button" className={css.menuRow} disabled>
            <Icon name="users" size={15} /> Signed-in readers <small>Coming soon</small>
          </button>
        </div>
        <div className={css.segmentHeading}>
          Your segments
          {!!available.length && <button type="button" disabled={available.length > MAX_CAMPAIGN_SEGMENTS && !allSelected}
            onClick={() => choose(chooseCampaignAudience(selection, allSelected ? [] : available))}>
            {allSelected ? "Clear all" : available.length > MAX_CAMPAIGN_SEGMENTS ? "Choose up to 20" : "Select all"}
          </button>}
        </div>
        <SegmentProblem error={options.error} retry={options.refresh} />
        {options.pending && <p role="status">Loading segments…</p>}
        {!!options.data && !rows.length && <p>No saved segments.</p>}
        {!!rows.length && <div className={css.audienceRows}>
          {rows.map(({ id, name, members, unavailable }) => {
            const selected = included.includes(id);
            return <button type="button" key={id} className={css.menuRow} aria-pressed={selected}
              disabled={!selected && (unavailable || included.length >= MAX_CAMPAIGN_SEGMENTS)}
              onClick={() => choose(chooseCampaignAudience(selection, selected ? included.filter((item) => item !== id) : [...included, id]))}>
              <Icon name={selected ? "check" : "users"} size={15} />
              <span>{name}</span>{members != null && <small>{number(members)}</small>}
            </button>;
          })}
        </div>}
        {(selection.emailExcludeSegments.length > 0 || (included.length > 0 && selection.audience !== "EVERYONE")) &&
          <p>{audienceLabel(selection, options.data).details}</p>}
      </>}
      {(advanced || dirty || missing.length > 0) && <>
        <p className={css.audienceStatus} role="status">
          {missing.length ? "Remove or replace unavailable selections to count recipients."
            : options.error && blocked ? "Recipient count unavailable"
              : preview.count !== undefined ? eligibleLabel(preview.count)
                : preview.error ? "Recipient count unavailable" : "Counting readers…"}
        </p>
        <SegmentProblem error={preview.error} retry={preview.retry} />
      </>}
      {advanced && <>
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
                          disabled={selected.length >= MAX_CAMPAIGN_SEGMENTS && !selected.includes(id)}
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
      </>}
      <div className={css.menuLinks}>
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
        {suppliedOptions && <button type="button" onClick={() => setAdvanced(!advanced)}>
          {advanced ? "Back to audiences" : "Advanced"}
        </button>}
      </div>
      {widening && (
        <label className={css.audienceOption}>
          <input type="checkbox" checked={confirmedWholeTier}
            onChange={(event) => setConfirmedWholeTier(event.target.checked)} />
          <span>Use the whole selected tier after exclusions</span>
        </label>
      )}
      <SegmentProblem error={saveError || previousError} />
      {(dirty || (onCancel && (advanced || !!previousError))) && (
        <div className={s.formActions}>
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
          <Button variant="primary" className={css.saveAudience} disabled={!dirty || blocked || preview.count === undefined || (widening && !confirmedWholeTier)}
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
  if (!audience) return null;
  const { label, details } = audienceLabel(audience, state.segments);
  const status = saving ? "Saving audience…" : missing || error ? "Count unavailable"
    : count === undefined ? "Counting readers…" : readerCount(count, !useSegmentsApi);
  const filters = audience.emailExcludeSegments.length || audience.audience !== "EVERYONE" ? details : "";
  const total = audience.emailIncludeSegments.length;
  return <>
    <DeliveryMenu label={compact ? "Who gets it" : "To"} value={total > 1 ? `${total} segments` : label}
      description={label} count={status} details={filters}
      disabled={disabled || saving} inline={!compact} iconClass={iconClass}>
      {(close) => (
        <CampaignAudiencePicker publicationId={publicationId} initial={audience} disabled={disabled || saving}
          suppliedOptions={options} previousError={saveError} canCreateSegments={state.canCreateSegments}
          onSave={async (...change) => {
            const succeeded = await state.save(...change);
            if (succeeded !== false) close();
            return succeeded;
          }}
          onCancel={() => { state.dismissError(); close(); }} />
      )}
    </DeliveryMenu>
    {!iconClass && <SegmentProblem error={saveError} />}
  </>;
}

/** Native popovers stay inside the modal's focus scope and escape the scrolling inspector. */
export function DeliveryMenu({ label, value, description = value, count, details, inline, disabled, iconClass, matchWidth, children }: {
  label: string;
  value: string;
  description?: string;
  count?: string;
  details?: string;
  inline?: boolean;
  disabled?: boolean;
  iconClass?: string;
  matchWidth?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (!open) {
      if (element.matches(":popover-open")) {
        element.hidePopover();
        trigger.current?.focus({ preventScroll: true });
      }
      return;
    }
    const place = () => {
      if (matchWidth && trigger.current) element.style.width = trigger.current.offsetWidth + "px";
      positionSegmentPopover(element, trigger.current, inline ? "end" : "start");
    };
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    place();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, inline, matchWidth]);

  const title = [description, count, details].filter(Boolean).join(", ");
  return (
    <div className={iconClass ? undefined : css.audienceControl}>
      {!inline && <span>{label}</span>}
      <button type="button" ref={trigger} className={iconClass ?? css.audienceTrigger} popoverTarget={id}
        aria-expanded={open} aria-haspopup="dialog" title={iconClass ? "Who gets it" : title}
        disabled={disabled} aria-label={`${label}: ${title}`}>
        {iconClass ? <Icon name="users" size={18} /> : <>
          <span><span>{inline && label + ": "}{value}</span>{count && <span>, {count}</span>}</span>
          <Icon name="down" size={14} />
        </>}
      </button>
      {details && !iconClass && <small>{details}</small>}
      <div className={css.audiencePopover} id={id} ref={panel} popover="auto" role="dialog" aria-label={label}
        onToggle={(event) => setOpen(event.newState === "open")}>
        {open && children(() => setOpen(false))}
      </div>
    </div>
  );
}
