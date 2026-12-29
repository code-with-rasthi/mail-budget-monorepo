"use client";

import { useCallback, useRef, useState } from "react";
import { listOptions, type AutomationDetail, type OptionKind } from "@/dashboard/automations-api";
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
  const latest = useRef(initial);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  /** `quiet` is for a dialog that shows the problem itself. */
  const change = useCallback((save: (current: AutomationDetail) => Promise<AutomationDetail>, quiet = false) => {
    setSaving(true);
    const task = queue.current.then(() => save(latest.current)).then((next) => {
      latest.current = next;
      setAutomation(next);
      setError("");
      return next;
    });
    const done = task.then(() => {}, (problem) => { if (!quiet) setError(errorMessage(problem)); }).then(() => {
      if (queue.current === done) setSaving(false);
    });
    queue.current = done;
    return task;
  }, []);
  return { automation, change, saving, error };
}
export type ChangeAutomation = ReturnType<typeof useAutomationEdits>["change"];

export function useOptions(kind: OptionKind) {
  const { publication } = useDashboard();
  const load = useCallback(() => listOptions(publication.id, kind), [publication.id, kind]);
  return useLoad(load);
}
