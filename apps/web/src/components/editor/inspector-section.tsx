"use client";

import { useId, useState, type ReactNode } from "react";
import { EditorIcon, type IconName } from "./editor-icon";
import styles from "./editor-shell.module.css";

export function InspectorSection({
  title,
  summary,
  initiallyOpen = false,
  add = false,
  children,
}: {
  title: string;
  summary?: ReactNode;
  initiallyOpen?: boolean;
  add?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <section className={styles.inspectorSection}>
      <button
        type="button"
        className={styles.disclosureButton}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className={styles.disclosureTitle}>{title}</span>
        {!open && summary != null && <span className={styles.disclosureSummary}>{summary}</span>}
        <span className={styles.disclosureIcon}>
          <EditorIcon name={!open && add ? "plus" : "chevron"} size={13} />
        </span>
      </button>
      <div id={id} className={styles.disclosureBody} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/** The "···" menu of the selected block. An item without a handler is switched off. */
export function BlockActions({ onMoveUp, onMoveDown, onDuplicate, onDelete }: {
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className={styles.blockActions} role="group" aria-label="Selected block actions">
      <button type="button" disabled={!onMoveUp} onClick={onMoveUp}><EditorIcon name="move-up" size={15} /> Move up</button>
      <button type="button" disabled={!onMoveDown} onClick={onMoveDown}><EditorIcon name="move-down" size={15} /> Move down</button>
      <button type="button" disabled={!onDuplicate} onClick={onDuplicate}><EditorIcon name="duplicate" size={15} /> Duplicate</button>
      <button type="button" disabled={!onDelete} onClick={onDelete} className={styles.deleteBlock}>
        <EditorIcon name="delete" size={15} /> Delete
      </button>
    </div>
  );
}

export function InspectorHeader({
  title,
  subtitle,
  icon,
  actions,
}: {
  title: string;
  subtitle?: string;
  icon: IconName;
  actions?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={styles.inspectorSelection}>
      <span className={styles.inspectorSelectionIcon}>
        <EditorIcon name={icon} size={16} />
      </span>
      <span className={styles.inspectorSelectionText}>
        <strong title={title}>{title}</strong>
        {subtitle && <small title={subtitle}>{subtitle}</small>}
      </span>
      {actions && (
        <details
          className={styles.inspectorActionMenu}
          open={open}
          onToggle={(event) => setOpen(event.currentTarget.open)}
        >
          <summary aria-label="Selected block actions" title="Selected block actions">
            ···
          </summary>
          <div
            className={styles.inspectorActionPopup}
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest("button:not(:disabled)"))
                setOpen(false);
            }}
          >
            {actions}
          </div>
        </details>
      )}
    </div>
  );
}
