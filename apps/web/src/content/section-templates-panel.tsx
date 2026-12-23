"use client";

import { useEffect, useState } from "react";
import { DraggableElement } from "../components/editor/editor-drag";
import { EditorIcon } from "../components/editor/editor-icon";
import { newsletterSectionTemplates, type NewsletterSectionCategory, type NewsletterSectionTemplate } from "./section-templates";
import { savedSectionImages, type SavedEmailSection } from "./saved-email-section";
import { listSavedEmailSections } from "./saved-email-sections-store";
import styles from "./newsletter-editor.module.css";

const categories: NewsletterSectionCategory[] = ["Header", "Story", "Pictures", "Lists", "Footer"];
export type EmailSectionFilter = "All" | "Saved" | NewsletterSectionCategory;

export function EmailSectionTemplatesPanel({ onInsert, onFullTemplates, filter, onFilter, publicationId, savedName }: {
  onInsert: (preset: NewsletterSectionTemplate, index?: number) => void;
  onFullTemplates: () => void;
  filter: EmailSectionFilter;
  onFilter: (category: EmailSectionFilter) => void;
  publicationId?: string;
  savedName?: string;
}) {
  const [search, setSearch] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [collection, setCollection] = useState<{ key: string; items: SavedEmailSection[]; error?: string }>();
  const key = `${publicationId ?? "local"}:${attempt}`;
  const result = collection?.key === key ? collection : undefined;
  useEffect(() => {
    let active = true;
    listSavedEmailSections(publicationId).then((items) => {
      if (active) setCollection({ key, items });
    }, (problem: unknown) => {
      if (active) setCollection({ key, items: [], error: problem instanceof Error ? problem.message : "Saved sections couldn’t be loaded." });
    });
    return () => { active = false; };
  }, [publicationId, key]);

  const matches = (preset: { name: string; category?: string }) =>
    `${preset.name} ${preset.category ?? ""}`.toLowerCase().includes(search.trim().toLowerCase());
  const visible = newsletterSectionTemplates.filter((preset) => (filter === "All" || preset.category === filter) && matches(preset));
  const saved = (result?.items ?? []).filter(matches).map((item): NewsletterSectionTemplate => ({
    id: item.id, name: item.name, section: item.section, category: "Saved",
    images: savedSectionImages(item.section),
  }));

  return (
    <div className={styles.sectionTemplates}>
      <h2>Section templates</h2>
      <label className={styles.sectionSearch}>
        <EditorIcon name="search" size={15} />
        <input aria-label="Search email sections" placeholder="Search sections" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <div className={styles.sectionFilters} role="group" aria-label="Email section categories">
        {(["All", "Saved", ...categories] as const).map((item) => (
          <button type="button" key={item} aria-pressed={filter === item} onClick={() => onFilter(item)}>{item}</button>
        ))}
      </div>
      {filter === "Saved" && savedName && <p role="status">Saved “{savedName}”.</p>}
      {filter === "Saved" && !result && <p role="status">Loading saved sections…</p>}
      {filter === "Saved" && result?.error && (
        <div role="alert">
          <p>{result.error}</p>
          <button type="button" className={styles.fullTemplatesLink} onClick={() => setAttempt((value) => value + 1)}>Try again</button>
        </div>
      )}
      {(filter === "All" || filter === "Saved") && saved.length > 0 && (
        <section aria-label="Saved section templates">
          <div className={styles.sectionCategory}>
            <h3>Saved sections</h3>
            {filter === "All" && <button type="button" onClick={() => onFilter("Saved")}>See saved</button>}
          </div>
          <div className={styles.sectionCards}>{saved.map((preset) => <SectionCard key={preset.id} preset={preset} onInsert={onInsert} />)}</div>
        </section>
      )}
      {categories.map((group) => {
        const cards = visible.filter((preset) => preset.category === group);
        if (!cards.length) return null;
        return (
          <section key={group} aria-label={`${group} templates`}>
            <div className={styles.sectionCategory}>
              <h3>{group}</h3>
              {filter === "All" && <button type="button" onClick={() => onFilter(group)} aria-label={`See all ${group.toLowerCase()} templates`}>See all</button>}
            </div>
            <div className={styles.sectionCards}>
              {cards.map((preset) => <SectionCard key={preset.id} preset={preset} onInsert={onInsert} />)}
            </div>
          </section>
        );
      })}
      {filter === "Saved" && result && !result.error && !saved.length && (
        <p role="status">{search.trim() ? "No matching saved sections." : "Select a section in your email and choose Save as my section."}</p>
      )}
      {filter !== "Saved" && !visible.length && (filter !== "All" || !saved.length) && <p role="status">No matching sections.</p>}
      <button type="button" className={styles.fullTemplatesLink} onClick={onFullTemplates}>Full email templates</button>
    </div>
  );
}

function SectionCard({ preset, onInsert }: {
  preset: NewsletterSectionTemplate;
  onInsert: (preset: NewsletterSectionTemplate, index?: number) => void;
}) {
  return (
    <DraggableElement type="EmailSection" label={preset.name} className={styles.sectionCard}
      onInsert={() => onInsert(preset)} insertPreset={(index) => onInsert(preset, index)}>
      <span className={styles.sectionThumbnail} data-tone={preset.tone} data-category={preset.category} aria-hidden="true">
        {preset.images?.length ? (
          <span className={styles.sectionImages}>
            {preset.images.map((src) => <span key={src} style={{ backgroundImage: `url(${JSON.stringify(src)})` }} />)}
          </span>
        ) : <span className={styles.sectionLines}><i /><i /><i /></span>}
      </span>
      <span>{preset.name}</span>
    </DraggableElement>
  );
}
