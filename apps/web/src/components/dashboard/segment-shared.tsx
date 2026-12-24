"use client";

import { useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { Icon } from "./icon";
import { Button } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

export const segmentPath = "/dashboard/subscribers/segments";
export const newSegmentPath = segmentPath + "/new";
export const presetSegmentPath = (id: string) => segmentPath + "/presets/" + id;
export const segmentNoticeDuration = 10_000;
export const number = (value: number) => value.toLocaleString();
export const date = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
export const percent = (value: number | null) =>
  value === null
    ? "Unavailable"
    : value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%";
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";
export const segmentTypes = { DYNAMIC: "Dynamic", STATIC: "Fixed list", MANUAL: "Manual" };

export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{
    load: () => Promise<T>;
    attempt: number;
    data?: T;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    load()
      .then((data) => {
        if (current) setState({ load, attempt, data });
      })
      .catch((error: unknown) => {
        if (current) setState({ load, attempt, error: errorMessage(error) });
      });
    return () => {
      current = false;
    };
  }, [load, attempt]);
  return {
    data: state?.data,
    error: state?.error,
    pending: state?.load !== load || state.attempt !== attempt,
    refresh: () => setAttempt((value) => value + 1),
  };
}

export function positionSegmentPopover(
  panel: HTMLElement,
  trigger: HTMLElement | null,
  align: "start" | "end" = "end",
) {
  if (!trigger || !panel.matches(":popover-open")) return;
  const anchor = trigger.getBoundingClientRect();
  const { width, height } = panel.getBoundingClientRect();
  const gap = 6;
  const edge = 8;
  const spaceBelow = window.innerHeight - anchor.bottom - gap - edge;
  const top =
    height > spaceBelow && anchor.top >= height + gap + edge
      ? anchor.top - height - gap
      : Math.min(anchor.bottom + gap, window.innerHeight - height - edge);

  panel.style.left =
    Math.max(
      edge,
      Math.min(align === "start" ? anchor.left : anchor.right - width, document.documentElement.clientWidth - width - edge),
    ) + "px";
  panel.style.top = Math.max(edge, top) + "px";
}

export function SegmentProblem({ error, retry }: { error?: string; retry?: () => void }) {
  return error ? (
    <div className={css.problem}>
      <p role="alert" className={s.error}>
        {error}
      </p>
      {retry && <Button onClick={retry}>Try again</Button>}
    </div>
  ) : null;
}

export function SegmentNotice({ path }: { path: string }) {
  const { notification, dismiss } = useDashboard();
  if (notification?.path !== path) return null;
  return (
    <div className={css.segmentNotice} role="status" data-tone={notification.tone}>
      <Icon name="check" size={18} />
      <div><strong>{notification.message}</strong><p>{notification.detail}</p></div>
      <Button variant="ghost" aria-label="Dismiss notification" onClick={dismiss}><Icon name="close" size={16} /></Button>
    </div>
  );
}
