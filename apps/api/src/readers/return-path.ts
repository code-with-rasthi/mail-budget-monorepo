const HERE = 'https://website.invalid';

/**
 * Where to go after signing in: a path on the same website, or the home page if `raw` could
 * lead anywhere else ("//evil.test", "/\evil.test", "https:…", "/a/..//evil.test").
 */
export function safeReturnPath(raw: string | undefined): string {
  if (!raw?.startsWith('/') || raw.length > 500) return '/';
  try {
    const url = new URL(raw, HERE);
    // Read again after `..` and backslashes are resolved, as a browser would.
    if (url.origin !== HERE || url.pathname.startsWith('//')) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}
