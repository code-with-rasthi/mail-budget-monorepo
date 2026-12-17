/**
 * Which hosts show a writer's public site, and which show this app (dashboard,
 * editors, sign-in). The API makes the final call on whether a site exists;
 * this only decides where to route the request.
 *
 * App hosts: the root domain, www., app. and api. under it, localhost and IP
 * addresses (health checks). Site hosts: <slug>.<root>, <slug>.localhost in
 * development, and any other domain (a writer's own, checked by the API).
 */
const OWN_SUBDOMAINS = new Set(["www", "app", "api"]);

export function siteHostname(rawHost: string | null, rootDomain: string): string | null {
  if (!rawHost) return null;
  const host = rawHost.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!host || host.startsWith("[") || /^[\d.]+$/.test(host)) return null;
  for (const root of [rootDomain, "localhost"]) {
    if (host === root) return null;
    if (host.endsWith("." + root)) {
      const sub = host.slice(0, -root.length - 1);
      return OWN_SUBDOMAINS.has(sub) ? null : host;
    }
  }
  return host.includes(".") ? host : null;
}

/** Internal route that renders public sites: /sites/<host>/<path>. */
export const SITES_ROUTE = "/sites";

/**
 * A publication's public site address: https://<slug>.<root>. In development,
 * without a site domain set, sites are served at http://<slug>.localhost:3000.
 */
export function publicationSiteUrl(
  slug: string,
  rootDomain: string | undefined,
  development: boolean,
): string {
  if (!rootDomain && development) return `http://${slug}.localhost:3000`;
  return `https://${slug}.${rootDomain ?? "mailbudget.app"}`;
}
