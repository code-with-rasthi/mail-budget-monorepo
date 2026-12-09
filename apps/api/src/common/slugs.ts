import { slugify } from '../publications/slug.js';

/** Lowercase letters, numbers and single hyphens, no hyphen at either end. */
export const URL_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `base` if free, else base-2, base-3 … (`taken` holds slugs starting with base). */
export function nextFreeSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
}

/** A slug for `text`, cut to `max`, with `fallback` when nothing usable is left. */
export function slugFrom(text: string, max: number, fallback: string): string {
  return slugify(text).slice(0, max).replace(/-+$/, '') || fallback;
}
