"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  audienceLabel,
  campaignTiers,
  missingAudienceSegments,
  needsWholeTierConfirmation,
  sameCampaignAudience,
  type AudienceSegment,
  type CampaignAudience,
  type CampaignTier,
} from "@/dashboard/campaign-audience-model";
import { listAudienceSegments, previewCampaignAudience } from "@/dashboard/posts-api";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { Icon } from "./icon";
import { errorMessage, number, positionSegmentPopover, SegmentProblem, useLoad } from "./segment-shared";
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
  const [result, setResult] = useState<{ request: typeof request; attempt: number; count?: number; error?: string }>();
  useEffect(() => {
    if (!request.key) return;
    const selected = JSON.parse(request.key) as CampaignAudience;
    let current = true;
    const timer = window.setTimeout(() => {
      previewCampaignAudience(request.publicationId, selected)
        .then(({ count }) => { if (current) setResult({ request, attempt, count }); })
        .catch((error: unknown) => { if (current) setResult({ request, attempt, error: errorMessage(error) }); });
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [request, attempt]);
  const data = result?.request === request && result.attempt === attempt ? result : undefined;
  return { count: data?.count, error: data?.error, retry: () => setAttempt((value) => value + 1) };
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
}: {
  publicationId: string;
  initial: CampaignAudience;
  disabled?: boolean;
  onSave: SaveAudience;
  onCancel?: () => void;
  suppliedOptions?: ReturnType<typeof useLoad<AudienceSegment[]>>;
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
            const items = [...(options.data ?? []), ...missing.filter((id) => selected.includes(id))
              .map((id): AudienceSegment => ({ id, name: "Unavailable segment" }))];
            return (
              <fieldset className={css.audienceOptions} key={field}>
                <legend>{title}</legend>
                {items.map(({ id, name, members }) => (
                  <label key={id} className={css.audienceOption} data-unavailable={missing.includes(id) || undefined}>
                    <input type="checkbox" checked={selected.includes(id)}
                      disabled={selected.length >= 20 && !selected.includes(id)}
                      onChange={() => toggle(field, id)} />
                    <span>{name}</span>
                    {members != null && <small>{number(members)}</small>}
                  </label>
                ))}
              </fieldset>
            );
          })}
        </>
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

export function CampaignAudienceControl({
  publicationId,
  audience,
  disabled,
  onSave,
}: {
  publicationId: string;
  audience: CampaignAudience;
  disabled?: boolean;
  onSave: SaveAudience;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pendingSave = useRef(false);
  const loadOptions = useCallback(() => listAudienceSegments(publicationId), [publicationId]);
  const options = useLoad(loadOptions);
  const missing = !!options.data && missingAudienceSegments(audience, options.data).length > 0;
  const { label, details } = audienceLabel(audience, options.data);
  const preview = useCampaignAudiencePreview(publicationId, missing ? null : audience);
  useEffect(() => {
    const element = panel.current;
    if (!open || !element) return;
    const place = () => positionSegmentPopover(element, trigger.current);
    const observer = new ResizeObserver(place);
    observer.observe(element);
    window.addEventListener("resize", place);
    place();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open]);
  async function save(selection: CampaignAudience, updateTier: boolean, previous: CampaignAudience) {
    if (pendingSave.current) return false;
    pendingSave.current = true;
    setSaving(true);
    setError("");
    try {
      const succeeded = await onSave(selection, updateTier, previous);
      if (succeeded !== false && panel.current?.matches(":popover-open")) panel.current.hidePopover();
      return succeeded;
    } catch (reason) {
      setError(errorMessage(reason));
      return false;
    } finally {
      pendingSave.current = false;
      setSaving(false);
    }
  }

  return (
    <div className={css.audienceControl}>
      <span>To</span>
      <button type="button" ref={trigger} className={css.audienceTrigger} popoverTarget={id}
        disabled={disabled || saving} aria-label={`Change email audience: ${label}`}>
        <span>
          <strong>{label}</strong>
          <small>{saving ? "Saving audience…" : missing || preview.error ? "Recipient count unavailable"
            : preview.count != null ? eligibleLabel(preview.count) : "Counting readers…"}</small>
          {details && <small>{details}</small>}
        </span>
        <Icon name="down" size={14} />
      </button>
      {!open && error && <div className={css.audienceControlError}><SegmentProblem error={error} /></div>}
      <div className={css.audiencePopover} id={id} ref={panel} popover="auto"
        onToggle={(event) => {
          const opened = event.newState === "open";
          if (opened && pendingSave.current) {
            event.currentTarget.hidePopover();
            return;
          }
          setOpen(opened);
        }}>
        {open && (
          <>
            <SegmentProblem error={error} />
            <CampaignAudiencePicker publicationId={publicationId} initial={audience} disabled={disabled || saving}
              suppliedOptions={options} onCancel={() => panel.current?.hidePopover()} onSave={save} />
          </>
        )}
      </div>
    </div>
  );
}
