import { unsafeUrlFields } from '../documents/safe-url.js';

/**
 * Blanks links and images a document can't keep (javascript:, data: images
 * from the local prototype, blob: URLs …) so the rest of it can be
 * imported. Returns a copy and one warning per blanked value.
 */
export function blankUnsafeUrls<T>(doc: T): { doc: T; blanked: string[] } {
  const copy = structuredClone(doc);
  const blanked: string[] = [];
  for (const { owner, key, path } of unsafeUrlFields(copy)) {
    owner[key] = '';
    blanked.push(path);
  }
  return { doc: copy, blanked };
}
