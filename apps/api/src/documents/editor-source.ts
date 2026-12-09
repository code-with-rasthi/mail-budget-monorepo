import { join } from 'node:path';

/**
 * Loads a module from the editor's source (apps/web/src) in tests. Resolved
 * at runtime by Vitest so the API's TypeScript build never compiles web code.
 */
export function editorModule<T = Record<string, unknown>>(
  path: string,
): Promise<T> {
  return import(
    /* @vite-ignore */ join(import.meta.dirname, '../../../web/src', path)
  ) as Promise<T>;
}
