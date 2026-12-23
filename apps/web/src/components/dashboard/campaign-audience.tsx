"use client";

import Link from "next/link";
import { useSegmentsApi } from "@/dashboard/segment-source";
import { useCallback, useEffect, useState } from "react";
import {
  listAudienceSegments,
  previewCampaignAudience,
  type CampaignAudience,
} from "@/dashboard/posts-api";
import { errorMessage, number, segmentPath, SegmentProblem, useLoad } from "./segment-shared";
import { Button, Field } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

export function CampaignAudiencePicker({
  publicationId,
  initial,
  disabled,
  onSave,
}: {
  publicationId: string;
  initial: CampaignAudience;
  disabled?: boolean;
  onSave: (audience: CampaignAudience) => Promise<void | boolean>;
}) {
  const [selection, setSelection] = useState(initial);
  const [expanded, setExpanded] = useState(
    initial.emailIncludeSegments.length + initial.emailExcludeSegments.length > 0,
  );
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const key = JSON.stringify(selection);
  const loadOptions = useCallback(() => listAudienceSegments(publicationId), [publicationId]);
  const loadCount = useCallback(
    () =>
      previewCampaignAudience(publicationId, JSON.parse(key) as CampaignAudience).then(
        (result) => ({ ...result, key }),
      ),
    [publicationId, key],
  );
  const options = useLoad(loadOptions);
  const [preview, setPreview] = useState<{ count?: number; error?: string; key: string }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      loadCount()
        .then((value) => {
          if (active) setPreview(value);
        })
        .catch((error: unknown) => {
          if (active) setPreview({ key, error: errorMessage(error) });
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key, loadCount, attempt]);

  function toggle(field: "emailIncludeSegments" | "emailExcludeSegments", id: string) {
    setSelection((current) => ({
      ...current,
      [field]: current[field].includes(id)
        ? current[field].filter((item) => item !== id)
        : [...current[field], id],
    }));
  }

  async function save() {
    setBusy(true);
    setSaveError("");
    try {
      if ((await onSave(selection)) !== false) setSaved(key);
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const visible = preview?.key === key ? preview : undefined;
  return (
    <fieldset className={css.audience} disabled={disabled || busy}>
      <legend>Who gets it</legend>
      <p role="status">
        {visible?.count === undefined
          ? visible?.error
            ? "Recipient count unavailable"
            : "Counting readers…"
          : number(visible.count) +
            (useSegmentsApi ? " eligible readers" : " eligible sample readers")}
      </p>
      <SegmentProblem error={visible?.error} retry={() => setAttempt((value) => value + 1)} />
      <Field label="Email audience">
        <select
          value={selection.audience}
          onChange={(event) =>
            setSelection({
              ...selection,
              audience: event.target.value as CampaignAudience["audience"],
            })
          }
        >
          <option value="EVERYONE">Everyone</option>
          <option value="FREE">Free readers</option>
          <option value="PAID">Paid readers</option>
        </select>
      </Field>
      <Button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        Include and exclude segments
      </Button>
      {expanded && (
        <>
          <SegmentProblem error={options.error} retry={options.refresh} />
          {!options.data && !options.error && <p role="status">Loading segments…</p>}
          {options.data?.length === 0 && <p>No segments yet.</p>}
          {(["emailIncludeSegments", "emailExcludeSegments"] as const).map((field) => {
            const selected = selection[field];
            const items = options.data ?? [];
            const missing = options.data
              ? selected.filter((id) => !items.some((item) => item.id === id))
              : [];
            return (
              <fieldset key={field}>
                <legend>
                  {field === "emailIncludeSegments"
                    ? "Include only these segments"
                    : "Exclude these segments"}
                </legend>
                {[
                  ...items,
                  ...missing.map((id) => ({ id, name: "Unavailable segment (clear to remove)" })),
                ].map(({ id, name }) => (
                  <label key={id} className={s.checkLabel}>
                    <input
                      type="checkbox"
                      checked={selected.includes(id)}
                      disabled={selected.length >= 20 && !selected.includes(id)}
                      onChange={() => toggle(field, id)}
                    />
                    {name}
                  </label>
                ))}
              </fieldset>
            );
          })}
          <Link href={segmentPath}>Manage segments</Link>
        </>
      )}
      <SegmentProblem error={saveError} />
      {key !== saved && (
        <div className={s.actions}>
          <Button
            variant="primary"
            disabled={visible?.count === undefined}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save audience"}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
