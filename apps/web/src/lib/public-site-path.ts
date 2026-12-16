export function publicationSitePath(slug: string) {
  return "/sites/" + encodeURIComponent(slug);
}

/** Keep authored site links within this publication. Assets keep their app-relative URLs. */
export function publicationHref(sitePath: string, href: string) {
  const match = href.match(/^(\/(?![/\\])[^?#]*)(.*)$/);
  if (!match) return href;
  const [, path, suffix] = match;
  if (path === sitePath || path.startsWith(sitePath + "/")) return href;
  if (/^\/(?:templates|assets|editor|uploads)\//.test(path) || /\.[a-z0-9]+$/i.test(path))
    return href;
  return sitePath + (path === "/" ? "" : path) + suffix;
}
