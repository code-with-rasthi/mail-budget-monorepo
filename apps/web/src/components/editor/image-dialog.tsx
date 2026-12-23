"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { registerOverlayPortal } from "@puckeditor/core";
import shell from "./editor-shell.module.css";
import styles from "./image-tools.module.css";

export function ImageDialog({
  title,
  onClose,
  busy = false,
  children,
  className = "",
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement;
    // This dialog is already outside the canvas. Capturing pointerdown here
    // would prevent crop handles from starting a drag.
    const unregister = registerOverlayPortal(element, { disableDragOnFocus: false });
    element.showModal();
    return () => {
      element.close();
      unregister?.();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className={`${shell.pageDialog} ${styles.dialog} ${className}`}
      aria-label={title}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className={styles.dialogHeader}>
        <h2>{title}</h2>
        <button type="button" aria-label="Close dialog" disabled={busy} onClick={onClose}>
          ×
        </button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}
