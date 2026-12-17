import { slugProblem } from '../publications/slug.js';

/** What a request's host names: a publication's free subdomain, or a writer's own domain. */
export type SiteHost =
  { kind: 'subdomain'; slug: string } | { kind: 'custom'; hostname: string };

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** "News.Example.com.:443" → "news.example.com"; null when it isn't a usable hostname. */
export function normalizeHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[')) return null; // IPv6 literal
  host = host.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!host || host.length > 253) return null;
  const labels = host.split('.');
  if (!labels.every((label) => LABEL.test(label))) return null;
  if (labels.every((label) => /^\d+$/.test(label))) return null; // IPv4 address
  return host;
}

/**
 * Reads a host against the site root domains (e.g. ["mailbudget.app"], plus
 * "localhost" outside production). One label under a root is a publication
 * slug; our own names under a root (app, api, www, …) and the roots themselves
 * are not sites. Any other host is a candidate custom domain.
 */
export function parseSiteHost(raw: string, roots: string[]): SiteHost | null {
  const host = normalizeHost(raw);
  if (!host) return null;
  for (const root of roots) {
    if (host === root) return null;
    if (!host.endsWith('.' + root)) continue;
    const sub = host.slice(0, -root.length - 1);
    if (sub.includes('.') || slugProblem(sub)) return null;
    return { kind: 'subdomain', slug: sub };
  }
  if (!host.includes('.')) return null; // bare names like "localhost" or "intranet"
  return { kind: 'custom', hostname: host };
}
