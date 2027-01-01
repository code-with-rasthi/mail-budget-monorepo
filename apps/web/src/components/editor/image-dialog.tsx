"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { registerOverlayPortal } from "@puckeditor/core";
import { EditorDialog } from "./editor-dialog";
import styles from "./image-tools.module.css";

export function ImageDialog({
  className = "",
  ...props
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // This dialog is already outside the canvas. Capturing pointerdown here
  // would prevent crop handles from starting a drag.
  useLayoutEffect(() => registerOverlayPortal(dialog.current!, { disableDragOnFocus: false }), []);
  return createPortal(
    <EditorDialog
      {...props}
      dialog={dialog}
      className={`${styles.dialog} ${className}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    />,
    document.body,
  );
}
