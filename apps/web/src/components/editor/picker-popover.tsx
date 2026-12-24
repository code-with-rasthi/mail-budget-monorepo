"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { registerOverlayPortal } from "@puckeditor/core";
import { EditorIcon } from "./editor-icon";
import styles from "./picker-popover.module.css";

export function PickerPopover({
  anchor,
  title,
  id,
  className,
  onClose,
  children,
}: {
  anchor: HTMLElement;
  title: string;
  id?: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = popup.current!;
    const unregister = registerOverlayPortal(panel, { disableDragOnFocus: false });
    function position() {
      const rect = anchor.getBoundingClientRect();
      const { width, height } = panel.getBoundingClientRect();
      const edge = 8;
      const beside = rect.left - width - edge >= edge && rect.right > innerWidth * 0.66;
      const left = beside ? rect.left - width - edge : rect.left;
      const below = rect.bottom + edge;
      const top = beside
        ? rect.top
        : below + height <= innerHeight - edge
          ? below
          : rect.top - height - edge;
      panel.style.left = `${Math.max(edge, Math.min(left, innerWidth - width - edge))}px`;
      panel.style.top = `${Math.max(edge, Math.min(top, innerHeight - height - edge))}px`;
    }
    panel.showPopover();
    position();
    panel.querySelector<HTMLElement>("[data-picker-focus]")?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      unregister?.();
    };
  }, [anchor]);

  return createPortal(
    <div
      ref={popup}
      id={id}
      popover="auto"
      role="dialog"
      aria-label={title}
      className={className ? `${styles.popup} ${className}` : styles.popup}
      onToggle={(event) => {
        if (event.newState === "closed" && event.currentTarget.isConnected) onClose();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className={styles.heading}>
        <strong>{title}</strong>
        <button
          type="button"
          className={styles.close}
          aria-label={`Close ${title.toLowerCase()}`}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {children}
    </div>,
    document.body,
  );
}

export function PickerTrigger({
  label,
  value,
  onOpen,
  open,
  id,
  compact,
  disabled,
  preserveFocus,
  pressed,
}: {
  label: string;
  value: ReactNode;
  onOpen: (anchor: HTMLButtonElement) => void;
  open: boolean;
  id?: string;
  compact?: boolean;
  disabled?: boolean;
  preserveFocus?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className={compact ? styles.compactTrigger : styles.trigger}
      aria-label={label}
      aria-haspopup="dialog"
      aria-controls={id}
      aria-expanded={open}
      aria-pressed={pressed}
      disabled={disabled}
      onPointerDown={preserveFocus ? (event) => event.preventDefault() : undefined}
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <span>{value}</span>
      <EditorIcon name="chevron" size={12} />
    </button>
  );
}
