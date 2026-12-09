import { isSafeUrl } from '../documents/safe-url.js';

/**
 * Blanks links and images a document can't keep (javascript:, data: images
 * from the local prototype, blob: URLs …) so the rest of it can be
 * imported. Returns a copy and one warning per blanked value.
 */
export function blankUnsafeUrls<T>(doc: T): { doc: T; blanked: string[] } {
  const copy = structuredClone(doc);
  const blanked: string[] = [];
  const visit = (value: unknown, path: string) => {
    if (Array.isArray(value)) value.forEach((v, i) => visit(v, `${path}.${i}`));
    else if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      for (const [key, v] of Object.entries(obj)) {
        const at = path ? `${path}.${key}` : key;
        if (
          typeof v === 'string' &&
          ['href', 'url', 'src', 'image'].includes(key)
        ) {
          const image = key === 'src' || key === 'image';
          if (v.length > 2048 || !isSafeUrl(v, { image })) {
            obj[key] = '';
            blanked.push(at);
          }
        } else visit(v, at);
      }
    }
  };
  visit(copy, '');
  return { doc: copy, blanked };
}
