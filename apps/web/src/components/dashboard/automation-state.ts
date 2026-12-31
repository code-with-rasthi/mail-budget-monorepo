"use client";

import { useCallback, useRef, useState } from "react";
import { isVersionConflict } from "@/dashboard/automation-requests";
import { listOptions, listUnavailable, type AutomationDetail, type OptionKind } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { errorMessage, useLoad } from "./segment-shared";

/**
 * The open automation. Changes are saved one after another, each on top of the answer to the one
 * before, because the API refuses an edit of an older revision.
 */
export function useAutomationEdits(initial: AutomationDetail) {
  const [automation, setAutomation] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  /** Someone else saved it first. Nothing more can be saved until the newest version is loaded. */
  const [conflict, setConflict] = useState(false);
  const latest = useRef(initial);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  /** `quiet` is for a dialog that shows the problem itself. */
  const change = useCallback((save: (current: AutomationDetail) => Promise<AutomationDetail>, quiet = false) => {
    setSaving(true);
    const task = queue.current.then(() => save(latest.current)).then((next) => {
      latest.current = next;
      setAutomation(next);
      setError("");
      setConflict(false);
      return next;
    });
    const done = task.then(() => {}, (problem) => {
      if (isVersionConflict(problem)) setConflict(true);
      if (!quiet) setError(errorMessage(problem));
    }).then(() => {
      if (queue.current === done) setSaving(false);
    });
    queue.current = done;
    return task;
  }, []);
  /** Resolves when every change so far is saved, or was refused. */
  const settled = useCallback(() => queue.current, []);
  return { automation, change, settled, saving, error, conflict };
}
export type ChangeAutomation = ReturnType<typeof useAutomationEdits>["change"];

export function useOptions(kind: OptionKind) {
  const { publication } = useDashboard();
  const load = useCallback(() => listOptions(publication.id, kind), [publication.id, kind]);
  return useLoad(load);
}

/** Why some goals and starts cannot be picked now. The API knows again when one is made. */
export function useUnavailable() {
  const { publication } = useDashboard();
  return useLoad(useCallback(() => listUnavailable(publication.id), [publication.id])).data;
}
