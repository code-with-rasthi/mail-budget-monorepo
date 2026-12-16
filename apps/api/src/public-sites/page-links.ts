/**
 * Menu links in a website copied from a catalog template name pages by the
 * template's page keys ("cloudline-about"). This maps those keys to the site's
 * own page ids, matching each template page to the site page at the same path.
 */
export function templatePageIds(
  templateContent: unknown,
  pages: { id: string; path: string }[],
): Record<string, string> {
  const source = (templateContent as { pages?: unknown } | null)?.pages;
  const ids: Record<string, string> = {};
  if (!Array.isArray(source)) return ids;
  for (const item of source as { key?: unknown; path?: unknown }[]) {
    if (typeof item?.key !== 'string' || typeof item.path !== 'string')
      continue;
    const page = pages.find((p) => p.path === item.path);
    if (page) ids[item.key] = page.id;
  }
  return ids;
}

/** Replaces every `pageId` found in `ids`, at any depth; untouched parts are shared, not copied. */
export function rebindPageIds<T>(value: T, ids: Record<string, string>): T {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      const next = node.map(visit);
      return next.some((v, i) => v !== node[i]) ? next : node;
    }
    if (!node || typeof node !== 'object') return node;
    let copy: Record<string, unknown> | null = null;
    for (const [key, child] of Object.entries(node)) {
      const next =
        key === 'pageId' && typeof child === 'string' && ids[child]
          ? ids[child]
          : visit(child);
      if (next !== child) {
        copy ??= { ...(node as Record<string, unknown>) };
        copy[key] = next;
      }
    }
    return copy ?? node;
  };
  return visit(value) as T;
}
