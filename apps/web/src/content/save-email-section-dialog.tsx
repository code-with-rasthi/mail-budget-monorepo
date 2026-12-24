"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useId, useRef, useState } from "react";
import { EditorIcon } from "../components/editor/editor-icon";
import { literalColorHex, paletteHex } from "../puck/shared/palette";
import type { EmailAppearance } from "../puck/newsletter/email-appearance";
import { savedSectionImages, snapshotEmailSection, type ReusableEmailSection, type SavedEmailSection } from "./saved-email-section";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./saved-email-section.module.css";

export function SaveEmailSectionDialog({ section, appearance, onClose, onSave }: {
  section: ReusableEmailSection;
  appearance: EmailAppearance;
  onClose: () => void;
  onSave: (section: SavedEmailSection) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const request = useRef<{ name: string; includeContent: boolean; id: string }>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [name, setName] = useState(() => (section.props.name || "Section").slice(0, 80));
  const [includeContent, setIncludeContent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const images = savedSectionImages(section);
  const background = literalColorHex(section.props.style.background) ?? paletteHex(section.props.style.background) ?? "#FFFFFF";

  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement;
    element.showModal();
    nameInput.current?.select();
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  async function save() {
    const title = name.trim();
    if (!title || saving) return;
    if (request.current?.name !== title || request.current.includeContent !== includeContent) {
      request.current = { name: title, includeContent, id: crypto.randomUUID() };
    }
    setSaving(true);
    setError("");
    try {
      const snapshot = snapshotEmailSection(section, includeContent, appearance);
      snapshot.props.name = title;
      await onSave({ ...request.current, section: snapshot });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The section couldn’t be saved.");
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className={`${shell.pageDialog} ${styles.dialog}`} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <header className={styles.heading}>
          <div><h2 id={titleId}>Save this section</h2><p id={descriptionId}>Use it again in your next emails.</p></div>
          <button type="button" className={styles.close} disabled={saving} aria-label="Close save section" onClick={onClose}>×</button>
        </header>
        <div className={styles.preview} aria-hidden="true">
          <div className={styles.sample} style={{ backgroundColor: background }}>
            {images.length > 0 && <div className={styles.photos}>{images.map((image) => <img key={image} src={image} alt="" />)}</div>}
            <div className={styles.lines}><i /><i /><i /></div>
          </div>
        </div>
        <label>Name<input ref={nameInput} value={name} maxLength={80} required disabled={saving} onChange={(event) => setName(event.target.value)} /></label>
        <label className={styles.option}>
          <span>Keep my words and picture<small>Off saves only the look.</small></span>
          <input type="checkbox" role="switch" aria-label="Keep my words and picture" className={styles.switch}
            checked={includeContent} disabled={saving} onChange={(event) => setIncludeContent(event.target.checked)} />
        </label>
        {error && <p role="alert" className={shell.pageError}>{error}</p>}
        <div className={shell.pageDialogActions}>
          <button type="button" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={shell.pagePrimary} disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save section"}</button>
        </div>
      </form>
    </dialog>
  );
}

export function SaveEmailSectionAction({ onClick }: { onClick: () => void }) {
  return (
    <section className={styles.reuse} aria-label="Reuse section">
      <h3>Reuse</h3>
      <button type="button" onClick={onClick}><EditorIcon name="plus" size={13} /> Save as my section</button>
    </section>
  );
}
