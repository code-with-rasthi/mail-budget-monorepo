"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./sample-content-dialog.module.css";

/** Shown instead of leaving the editor while the latest changes are only in this page. */
export function UnsavedChangesDialog({
  problem, conflict, onSave, onLeave, onClose,
}: {
  problem: string;
  /** Someone else saved first, so these changes can only be kept as a copy. */
  conflict?: boolean;
  onSave: () => Promise<unknown>;
  onLeave: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    save.current!.focus(); // the dialog would start on "Leave without saving"
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="unsaved-changes-title"
      aria-describedby="unsaved-changes-text"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2 id="unsaved-changes-title">Your latest changes aren’t saved</h2>
        <p id="unsaved-changes-text" role="status">{problem}</p>
      </header>
      <footer>
        <button type="button" onClick={onLeave}>Leave without saving</button>
        <button type="button" onClick={onClose}>Stay here</button>
        <button ref={save} type="button" className={styles.primary} aria-disabled={saving} onClick={() => {
          if (saving) return;
          setSaving(true);
          void onSave().finally(() => setSaving(false));
        }}>
          {saving ? "Saving…" : conflict ? "Save as a copy" : "Try again"}
        </button>
      </footer>
    </dialog>
  );
}
