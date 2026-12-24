"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import type { InlineStyle } from "./inline-format";
import { InspectorSection } from "./inspector-section";
import { EditorIcon } from "./editor-icon";
import styles from "./editor-shell.module.css";

type InlineControls = {
  pressed: (style: InlineStyle) => boolean;
  toggle: (style: InlineStyle) => void;
  openLink: () => void;
  href: string;
  disabled: boolean;
};

const active = new Map<string, InlineControls>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The inspector and the canvas toolbar operate on the same ProseMirror selection. */
export function InlineInspectorBridge({ id, controls }: { id: string; controls: InlineControls }) {
  useLayoutEffect(() => {
    active.set(id, controls);
    notify();
    return () => {
      if (active.get(id) !== controls) return;
      active.delete(id);
      notify();
    };
  }, [id, controls]);
  return null;
}

function useInlineControls(id: string) {
  return useSyncExternalStore(
    subscribe,
    () => active.get(id),
    () => undefined,
  );
}

const looks = [
  ["bold", "Bold", "B"],
  ["italic", "Italic", "I"],
  ["underline", "Underline", "U"],
  ["strike", "Strikethrough", "S"],
] as const;

export function InlineLook({ id }: { id: string }) {
  const controls = useInlineControls(id);
  return (
    <div className={styles.fieldRow}>
      <span>Look</span>
      <div className={styles.inspectorSegments} role="group" aria-label="Text look">
        {looks.map(([style, label, letter]) => (
          <button
            key={style}
            type="button"
            aria-label={label}
            title={label}
            data-look={style}
            disabled={!controls || controls.disabled}
            aria-pressed={!!controls?.pressed(style)}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => controls?.toggle(style)}
          >
            {letter}
          </button>
        ))}
      </div>
    </div>
  );
}

export function InlineLink({ id }: { id: string }) {
  const controls = useInlineControls(id);
  return (
    <InspectorSection title="Link" summary={controls?.href || "None"} add={!controls?.href}>
      <button
        type="button"
        className={styles.inspectorAccentButton}
        disabled={!controls || controls.disabled}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => controls?.openLink()}
      >
        <EditorIcon name="link" size={15} />
        {controls?.href ? "Edit link" : "Add link"}
      </button>
    </InspectorSection>
  );
}
