const HERE = "https://website.invalid";

/** `value` as a path on this website, or null if a browser could read it as anywhere else. */
export function localPath(value: string | null | undefined): string | null {
  // Browsers drop tabs and line breaks from addresses, so "/\t/evil.test" is "//evil.test".
  if (!value?.startsWith("/") || /\p{Cc}/u.test(value)) return null;
  try {
    const url = new URL(value, HERE);
    // Read again after `..` and backslashes are resolved, as a browser would.
    if (url.origin !== HERE || url.pathname.startsWith("//")) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

/** Only same-site relative paths, so `?next=` can't send people to another site. */
export function safeNext(value: string | null | undefined, fallback = "/dashboard") {
  return localPath(value) ?? fallback;
}
