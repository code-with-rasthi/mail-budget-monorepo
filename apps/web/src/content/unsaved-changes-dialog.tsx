"use client";
import { useEffect, useRef, useState } from "react";
import { EditorDialog } from "../components/editor/editor-dialog";
import shell from "../components/editor/editor-shell.module.css";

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
  const save = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  // The pop-up would start on "Leave without saving".
  useEffect(() => save.current!.focus(), []);
  return (
    <EditorDialog title="Your latest changes aren’t saved" subtitle={<span role="status">{problem}</span>} onClose={onClose}>
      <footer className={shell.pageDialogActions}>
        <button type="button" onClick={onLeave}>Leave without saving</button>
        <button type="button" onClick={onClose}>Stay here</button>
        <button ref={save} type="button" className={shell.pagePrimary} aria-disabled={saving} onClick={() => {
          if (saving) return;
          setSaving(true);
          void onSave().finally(() => setSaving(false));
        }}>
          {saving ? "Saving…" : conflict ? "Save as a copy" : "Try again"}
        </button>
      </footer>
    </EditorDialog>
  );
}
