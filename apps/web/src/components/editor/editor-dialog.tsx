"use client";

import { useEffect, useId, useRef, type ComponentProps, type ReactNode, type RefObject } from "react";
import { EditorIcon } from "./editor-icon";
import { returnFocus } from "./return-focus";
import styles from "./editor-shell.module.css";

/** Opens a dialog, and puts the keyboard back where it was when the dialog goes away. */
export function useOpenDialog(dialog: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => {
      element.close();
      returnFocus(opener);
    };
  }, [dialog]);
}

/**
 * The pop-up both editors use: one title size, corner size and close button, and Esc closes it.
 * Put the buttons at the end in a `.pageDialogActions`.
 */
export function EditorDialog({
  title, subtitle, busy = false, onClose, dialog: given, className = "", children, ...rest
}: Omit<ComponentProps<"dialog">, "title" | "ref" | "onCancel" | "onClose"> & {
  title: ReactNode;
  subtitle?: ReactNode;
  /** While something is being saved the pop-up stays open. */
  busy?: boolean;
  onClose: () => void;
  dialog?: RefObject<HTMLDialogElement | null>;
}) {
  const own = useRef<HTMLDialogElement>(null);
  const dialog = given ?? own;
  const titleId = useId();
  const subtitleId = useId();
  useOpenDialog(dialog);
  return (
    <dialog
      {...rest}
      ref={dialog}
      className={`${styles.pageDialog} ${className}`}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      onCancel={(event) => {
        // Closing a file chooser inside the pop-up also sends "cancel" up to here.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClose={() => {
        // Browsers may close a dialog on a repeated Escape without letting it object.
        if (!dialog.current || dialog.current.open) return;
        dialog.current.showModal();
        if (!busy) onClose();
      }}
    >
      <header className={styles.dialogHeading}>
        <h2 id={titleId} className={styles.dialogTitle}>{title}</h2>
        {subtitle && <p id={subtitleId}>{subtitle}</p>}
      </header>
      {children}
      {/* Last, so the keyboard starts in the first field and not on this button. */}
      <DialogClose disabled={busy} onClick={onClose} />
    </dialog>
  );
}

export function DialogClose({ label = "Close", ...props }: Pick<ComponentProps<"button">, "ref" | "disabled" | "onClick"> & {
  label?: string;
}) {
  return <button type="button" className={styles.dialogClose} aria-label={label} {...props}><EditorIcon name="close" size={18} /></button>;
}
