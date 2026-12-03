"use client";

import type { Data } from "@puckeditor/core";
import { useMemo, useSyncExternalStore } from "react";

// Boilerplate storage: keeps the page in the browser until the API exists.
const KEY = "puck:page";

export const emptyData: Data = { root: { props: {} }, content: [] };

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

/** The saved page, or null while rendering on the server. */
export function useStoredData(): Data | null {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return useMemo(() => {
    if (raw === null) return null;
    try {
      return raw ? (JSON.parse(raw) as Data) : emptyData;
    } catch {
      return emptyData;
    }
  }, [raw]);
}

export function saveData(data: Data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // Storage can be unavailable (private mode); nothing to do in the boilerplate.
  }
}
