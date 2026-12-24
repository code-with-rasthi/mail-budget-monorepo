import { api } from "../lib/api";
import { isSavedEmailSection, type SavedEmailSection } from "./saved-email-section";

const localKey = "budgetly.email-sections.v1";
const endpoint = (publicationId: string) => `/publications/${publicationId}/email-sections`;

function localSections(): SavedEmailSection[] {
  const stored = window.localStorage.getItem(localKey);
  if (stored === null) return [];
  const items: unknown = JSON.parse(stored);
  if (!Array.isArray(items) || !items.every(isSavedEmailSection)) {
    throw new Error("The saved sections on this browser couldn’t be read.");
  }
  return items;
}

export async function listSavedEmailSections(publicationId?: string) {
  if (!publicationId) return localSections();
  const result = await api<{ items: SavedEmailSection[] }>(endpoint(publicationId));
  return result.items;
}

export async function saveEmailSection(section: SavedEmailSection, publicationId?: string) {
  if (new Blob([JSON.stringify(section.section)]).size > 200_000) throw new Error("This section is too large to save.");
  if (publicationId) return api<SavedEmailSection>(endpoint(publicationId), { method: "POST", body: section });
  const items = localSections();
  const existing = items.find((item) => item.id === section.id);
  if (existing) return existing;
  window.localStorage.setItem(localKey, JSON.stringify([section, ...items]));
  return section;
}
