const HERE = 'https://website.invalid';

/**
 * `value` as a path on the same website, or null if it could lead anywhere else
 * ("//evil.test", "/\evil.test", "https:…", "/a/..//evil.test").
 */
export function localPath(value: unknown): string | null {
  // Browsers drop tabs and line breaks from addresses, so "/\t/evil.test" is "//evil.test".
  if (typeof value !== 'string' || !value.startsWith('/') || /\p{Cc}/u.test(value)) return null;
  try {
    const url = new URL(value, HERE);
    // Read again after `..` and backslashes are resolved, as a browser would.
    if (url.origin !== HERE || url.pathname.startsWith('//')) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}
