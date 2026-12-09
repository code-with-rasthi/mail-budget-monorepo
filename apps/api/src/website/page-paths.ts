/**
 * Page URL rules, the same as the editor's validatePage/normalizePath
 * (apps/web/src/components/editor/workspace-model.ts).
 */
const RESERVED = new Set([
  'editor',
  'api',
  'preview',
  'templates',
  '_next',
  'admin',
  'assets',
  'favicon.ico',
  'robots.txt',
  'sitemap.xml',
]);

const PATH = /^\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

export function normalizePath(path: string): string {
  return `/${path
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')}`;
}

/** Why `path` can't be used for a page (home or not), or null if it can. */
export function pathProblem(path: string, isHome: boolean): string | null {
  if (isHome) return path === '/' ? null : 'The home page URL must stay /';
  if (path === '/') return 'Only the home page can use /';
  if (path.length > 200) return 'Use a shorter URL';
  if (!PATH.test(path))
    return 'Use letters, numbers and hyphens in the URL, for example /about-us';
  if (RESERVED.has(path.split('/')[1])) return 'This URL is reserved';
  return null;
}

/** A page URL from a page name: "About us" → /about-us. */
export function pathFromTitle(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  const path = `/${slug || 'new-page'}`;
  return RESERVED.has(path.slice(1)) ? `${path}-page` : path;
}

/** `path`, or path-2, path-3 … when taken. */
export function freePath(path: string, taken: Set<string>): string {
  if (!taken.has(path)) return path;
  for (let n = 2; ; n++) if (!taken.has(`${path}-${n}`)) return `${path}-${n}`;
}
