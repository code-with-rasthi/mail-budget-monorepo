/** Keep page links inside a template preview while preserving asset URLs. */
export function templatePreviewHref(base: string, href: string) {
  const match = href.match(/^(\/(?![/\\])[^?#]*)(.*)$/);
  if (!match) return href;
  const [, path, suffix] = match;
  if (path === base || path.startsWith(base + "/")) return href;
  if (/^\/(?:templates|assets|editor|uploads)\//.test(path) || /\.[a-z0-9]+$/i.test(path))
    return href;
  return base + (path === "/" ? "" : path) + suffix;
}
