import { ApiError, api } from "../lib/api.ts";

const pause = (milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); });

/**
 * One click that must happen once, such as making a copy. Each click gets its own key. While the API
 * is busy, or when its answer got lost, the same request goes out again with the same key, so the
 * API answers it again instead of doing it twice.
 */
export async function command<T>(path: string, body: unknown, waits: readonly number[] = [1000, 2000], { method = "POST", headers: extra = {} }: { method?: string; headers?: Record<string, string> } = {}): Promise<T> {
  const headers = { ...extra, "Idempotency-Key": crypto.randomUUID() };
  for (let attempt = 0; ; attempt++) {
    try {
      return await api<T>(path, { method, body, headers });
    } catch (problem) {
      const again = problem instanceof ApiError && (problem.code === "busy" || problem.code === "network");
      if (!again || attempt >= waits.length) throw problem;
      await pause(waits[attempt]);
    }
  }
}

/** It was deleted, or it is not kept any longer. */
export const isGone = (problem: unknown) => problem instanceof ApiError && problem.status === 404;

/** Someone else, or another tab, saved this automation first. Nothing of this change was saved. */
export const isVersionConflict = (problem: unknown) => problem instanceof ApiError && problem.code === "version_conflict";
