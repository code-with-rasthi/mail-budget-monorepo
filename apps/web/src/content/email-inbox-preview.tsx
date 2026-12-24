"use client";

import { useEffect, useRef, useState } from "react";
import { EMAIL_SUBJECT_LIMIT, type EmailEnvelope } from "../puck/newsletter/email-envelope";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./newsletter-editor.module.css";

type FieldsProps = {
  value: Partial<EmailEnvelope>;
  automatic?: EmailEnvelope;
  preheaderLimit: number;
  onChange: (value: Partial<EmailEnvelope>) => void;
  disabled?: boolean;
  showLength?: boolean;
};

export function EmailEnvelopeFields({ value, automatic, preheaderLimit, onChange, disabled, showLength }: FieldsProps) {
  const subject = value.subject ?? automatic?.subject ?? "";
  const length = (subject.trim() || automatic?.subject || "").length;
  return (
    <>
      <label>
        Subject
        <input data-post-field="subject" value={subject} maxLength={EMAIL_SUBJECT_LIMIT} disabled={disabled}
          onChange={(event) => onChange({ ...value, subject: event.target.value })} />
      </label>
      {(showLength || (automatic && value.subject !== undefined)) && (
        <div className={styles.envelopeHint}>
          {showLength && <span data-long={length > 50 || undefined}>{length} characters{length > 50 && " · May be shortened on phones"}</span>}
          {automatic && value.subject !== undefined && (
            <button type="button" disabled={disabled} onClick={() => onChange({ ...value, subject: undefined })}>Use post title</button>
          )}
        </div>
      )}
      <label>
        Preview text
        <textarea data-post-field="preheader" value={value.preheader ?? automatic?.preheader ?? ""} rows={showLength ? 1 : 2} maxLength={preheaderLimit}
          disabled={disabled} onChange={(event) => onChange({ ...value, preheader: event.target.value })} />
      </label>
      {automatic && value.preheader !== undefined && (
        <div className={styles.envelopeHint}>
          <button type="button" disabled={disabled} onClick={() => onChange({ ...value, preheader: undefined })}>Use post excerpt</button>
        </div>
      )}
    </>
  );
}

export function EmailInboxPreview({ value, automatic, preheaderLimit, sender, fallbackSubject, personalize, onClose, onSave, disabled }:
  Pick<FieldsProps, "value" | "automatic" | "preheaderLimit" | "disabled"> & {
    sender: string;
    fallbackSubject?: string;
    personalize?: (text: string) => string;
    onClose: () => void;
    onSave: (value: Partial<EmailEnvelope>) => void;
  }) {
  const [draft, setDraft] = useState(value);
  const dialog = useRef<HTMLDialogElement>(null);
  const rawSubject = draft.subject?.trim() || automatic?.subject || fallbackSubject || "";
  const rawPreheader = draft.preheader?.trim() ?? automatic?.preheader ?? "";
  const subject = personalize?.(rawSubject) ?? rawSubject;
  const preheader = personalize?.(rawPreheader) ?? rawPreheader;
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog ref={dialog} className={`${shell.pageDialog} ${styles.inboxDialog}`} aria-labelledby="inbox-preview-heading"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form onSubmit={(event) => { event.preventDefault(); if (!disabled) onSave(draft); }}>
        <button type="button" className={styles.inboxClose} aria-label="Close inbox preview" onClick={onClose}>×</button>
        <h2 id="inbox-preview-heading">How it looks in the inbox</h2>
        <p>Keep the subject short and the preview text helpful.</p>
        <div className={styles.inboxFields}>
          <EmailEnvelopeFields value={draft} automatic={automatic} preheaderLimit={preheaderLimit}
            onChange={setDraft} disabled={disabled} showLength />
        </div>
        <ul className={styles.inboxRows} aria-label="Inbox example">
          <InboxRow sender={sender} subject={subject || "Untitled email"} preheader={preheader} current />
          <InboxRow sender="Avenue" subject="Your week in design" preheader="Three rooms worth a look" />
          <InboxRow sender="Forma" subject="New rules of public space" preheader="Plus a map of the best squares" />
        </ul>
        <div className={shell.pageDialogActions}>
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className={shell.pagePrimary} disabled={disabled}>Save</button>
        </div>
      </form>
    </dialog>
  );
}

function InboxRow({ sender, subject, preheader, current = false }: EmailEnvelope & { sender: string; current?: boolean }) {
  return (
    <li className={styles.inboxRow} data-current={current || undefined}>
      <span className={styles.inboxAvatar} aria-hidden="true">{Array.from(sender.trim())[0]?.toUpperCase()}</span>
      <div className={styles.inboxMessage}>
        <span>{sender}</span>
        <strong title={subject}>{subject}</strong>
        {preheader && <span title={preheader}>{preheader}</span>}
      </div>
      <span className={styles.inboxTime}>{current ? "Now" : "Mon"}</span>
    </li>
  );
}
