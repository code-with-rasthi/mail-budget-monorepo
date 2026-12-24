"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PuckApi } from "@puckeditor/core";
import styles from "./formatting-toolbar.module.css";

// Measure in viewport pixels, outside the canvas zoom and clipping contexts.
export function useFloatingPosition(anchor: HTMLElement | null, element: HTMLElement | null) {
  useLayoutEffect(() => {
    if (!element || !anchor) return;
    const canvas = anchor.closest("[data-budgetly-canvas-scroll]");
    const place = () => {
      if (!anchor.isConnected) return;
      const bounds = canvas?.getBoundingClientRect();
      const block = anchor.getBoundingClientRect();
      const top = Math.max(0, bounds?.top ?? 0) + 6;
      const bottom = Math.min(innerHeight, bounds?.bottom ?? innerHeight) - 6;
      // On very small screens, let the tools extend over the side panels.
      const narrow = bounds && bounds.width < (element.tagName === "DIALOG" ? 270 : 400);
      const left = narrow ? 6 : Math.max(0, bounds?.left ?? 0) + 6;
      const right = narrow ? innerWidth - 6 : Math.min(innerWidth, bounds?.right ?? innerWidth) - 6;
      element.style.setProperty("max-width", `${Math.max(0, right - left)}px`);
      const { width, height } = element.getBoundingClientRect();
      const above = block.top - height - 8;
      const below = block.bottom + 8;
      const y = above < top && below + height <= bottom ? below : above;
      Object.assign(element.style, {
        top: `${Math.max(top, Math.min(y, bottom - height))}px`,
        left: `${Math.max(left, Math.min((block.left + block.right - width) / 2, right - width))}px`,
        visibility:
          element.tagName !== "DIALOG" &&
          (block.bottom < top || block.top > bottom || block.right < left || block.left > right)
            ? "hidden"
            : "visible",
      });
    };
    const observer = new ResizeObserver(place);
    observer.observe(element);
    observer.observe(anchor);
    if (canvas) observer.observe(canvas);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    place();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [anchor, element]);
}

export function ToolbarMenu({
  label,
  icon,
  children,
  disabled,
}: {
  label: string;
  icon: ReactNode;
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = () => menu?.hidePopover();
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={styles.tool}
        title={label}
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        popoverTarget={id}
        disabled={disabled}
        onPointerDown={(event) => event.preventDefault()}
      >
        {icon}
      </button>
      <div
        ref={setMenu}
        id={id}
        role="group"
        aria-label={label}
        popover="auto"
        className={styles.menu}
        onToggle={(event) => {
          const visible = event.currentTarget.matches(":popover-open");
          setOpen(visible);
          if (!visible || !trigger.current) return;
          const anchor = trigger.current.getBoundingClientRect();
          const rect = event.currentTarget.getBoundingClientRect();
          Object.assign(event.currentTarget.style, {
            left: `${Math.max(6, Math.min(anchor.right - rect.width, innerWidth - rect.width - 6))}px`,
            top: `${Math.max(6, Math.min(anchor.bottom + 5, innerHeight - rect.height - 6))}px`,
          });
        }}
      >
        {children(close)}
      </div>
    </>
  );
}

export function runBlockAction(
  api: PuckApi,
  id: string,
  action: "parent" | "duplicate" | "delete",
) {
  const current = api.getItemById(id);
  const selector = api.getSelectorForId(id);
  if (!current || !selector) return;
  const allowed = api.getPermissions({ item: current });
  if (action === "duplicate" && allowed.duplicate)
    api.dispatch({ type: "duplicate", sourceZone: selector.zone, sourceIndex: selector.index });
  if (action === "delete" && allowed.delete)
    api.dispatch({ type: "remove", zone: selector.zone, index: selector.index });
  if (action === "parent") {
    const parent = api.getParentById(id);
    api.dispatch({
      type: "setUi",
      ui: { itemSelector: parent ? api.getSelectorForId(parent.props.id) : null },
      recordHistory: false,
    });
  }
}
