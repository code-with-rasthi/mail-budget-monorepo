"use client";

import { useSyncExternalStore } from "react";
import { keepUndo, pendingUndo, watchUndo, type PendingUndo } from "@/dashboard/automation-undo";
import { useDashboard } from "@/dashboard/store";
import { Toast } from "./ui";

/** What the message says after an undo worked. */
export const undoneMessage = ({ kind, name, stays }: PendingUndo, words: string) => ({
  title: kind === "deleted" ? `${name} is back` : kind === "off" ? `${name} is on again` : "Your change is undone",
  detail: stays ? `${words} ${stays}` : words,
});

/** Stays until the time is up, also on another page. `valid` hides it when something else was changed since. */
export function UndoBar({ valid, undo }: { valid: (pending: PendingUndo) => boolean; undo: (pending: PendingUndo) => void }) {
  const { publication } = useDashboard();
  const pending = useSyncExternalStore(watchUndo, pendingUndo, () => null);
  if (!pending || pending.publicationId !== publication.id || !valid(pending)) return null;
  const { title, detail } = pending;
  return <Toast message={{ title, detail, action: { label: "Undo", onClick: () => undo(pending) } }} placement="bottom-center" onDismiss={() => keepUndo(null)} />;
}
