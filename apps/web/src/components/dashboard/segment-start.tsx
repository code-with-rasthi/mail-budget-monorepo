"use client";

import Link from "next/link";
import { useDashboard } from "@/dashboard/store";
import { Icon } from "./icon";
import { usePreview } from "./segment-editor";
import { suggestedSegments } from "./segment-presets";
import { newSegmentPath, number, segmentPath } from "./segment-shared";
import s from "./dashboard.module.css";
import css from "./segments.module.css";

function PresetCard({ preset }: { preset: (typeof suggestedSegments)[number] }) {
  const { publication } = useDashboard();
  const { data, error, retry } = usePreview(publication.id, preset.rules, true);
  return (
    <div className={css.startCardWrap}>
      <Link className={css.startCard} href={newSegmentPath + "?start=" + preset.id}>
        <div className={css.startCardTop}>
          <span className={css.startIcon}>
            <Icon name={preset.icon} size={18} />
          </span>
          {!error && (
            <span className={css.startCount}>
              {data ? number(data.matches) + (data.matches === 1 ? " reader" : " readers") : "Counting…"}
            </span>
          )}
        </div>
        <div className={css.startCardCopy}>
          <h3>{preset.name}</h3>
          <p>{"detail" in preset ? preset.detail : preset.description}</p>
        </div>
        <Icon name="arrow" size={16} />
      </Link>
      {/* Beside the link, not inside it: a button can't be part of a link. */}
      {error && (
        <button type="button" className={`${css.startCount} ${css.startRetry}`} onClick={retry}
          aria-label={`Count unavailable for ${preset.name}. Try again`}>
          Count unavailable <Icon name="refresh" size={13} />
        </button>
      )}
    </div>
  );
}

export function SegmentStart() {
  return (
    <section className={css.start} aria-labelledby="segment-start-heading">
      <div className={css.startToolbar}>
        <Link className={css.startBack} href={segmentPath}>
          <span>
            <Icon name="arrow" size={17} />
          </span>
          Segments
        </Link>
        <Link className={`${s.button} ${s.secondary} ${css.startCancel}`} href={segmentPath}>
          Cancel
        </Link>
      </div>
      <header className={css.startHeading}>
        <h2 id="segment-start-heading">Who do you want to reach?</h2>
        <p>Pick the closest one. You can change anything on the next step.</p>
      </header>
      <div className={css.startChoices}>
        <div className={css.startGrid}>
          {suggestedSegments.map((preset) => (
            <PresetCard key={preset.id} preset={preset} />
          ))}
        </div>
        <Link className={css.startScratch} href={newSegmentPath + "?start=scratch"}>
          <span className={css.startIcon}>
            <Icon name="plus" size={20} />
          </span>
          <span>
            <strong>Start from scratch</strong>
            <small>Choose your own rules, one at a time.</small>
          </span>
          <Icon name="arrow" size={17} />
        </Link>
      </div>
    </section>
  );
}
