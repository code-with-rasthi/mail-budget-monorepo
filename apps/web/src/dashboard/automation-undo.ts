/**
 * The last change that can be undone. The API gives its token only once, so it stays in memory while
 * the person goes to another page. After a delete that is the only way back.
 */
import type { UndoToken } from "./automations-api";

export type PendingUndo = UndoToken & {
  publicationId: string;
  id: string;
  name: string;
  kind: "off" | "deleted" | "published";
  /** What the bar says. */
  title: string;
  detail?: string;
  /** What stays as it is after the undo. */
  stays?: string;
};

/** The API allows 30 seconds. Counted here from its answer, because the clock of this computer can be wrong. */
const undoMs = 28_000;
let pending: PendingUndo | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export const pendingUndo = () => pending;
export function keepUndo(next: PendingUndo | null, ms = undoMs) {
  pending = next;
  clearTimeout(timer);
  if (next) timer = setTimeout(() => keepUndo(null), ms);
  for (const listener of listeners) listener();
}
export function watchUndo(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Every other change, even a new name, ends the undo. Then `revision` is not the one of that answer any more. */
export const canUndo = ({ id, kind, revision }: PendingUndo, automation: { id: string; revision: number } | undefined) =>
  !automation ? kind === "deleted" : automation.id !== id || automation.revision === revision;
