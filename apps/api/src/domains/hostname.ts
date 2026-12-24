import { getDomain, getPublicSuffix } from 'tldts';

/**
 * Checks a domain a writer typed before anything is sent to Cloudflare or SES.
 *
 * Websites are never served on a main domain (example.com) itself: most DNS
 * providers can't put the CNAME that Cloudflare for SaaS relies on there. A
 * writer who enters one gets their site at www.example.com, and forwards the
 * main domain to it at their provider (see forwarding.ts).
 */
export type HostnameProblem =
  'invalid' | 'public_suffix' | 'platform_domain' | 'wildcard';

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

export const HOSTNAME_MESSAGES: Record<HostnameProblem, string> = {
  invalid:
    'Enter a domain such as news.example.com, without https://, a port or a path.',
  public_suffix:
    'This is a shared ending, like .com or .co.uk. Enter the full domain you own, such as example.co.uk.',
  platform_domain:
    'This address is part of Publinn. Enter a domain you own instead.',
  wildcard: 'Wildcard domains aren’t supported. Enter one exact domain.',
};

// The public suffix list has two parts. ICANN endings (com, co.uk) come from
// registries. Private ones (uk.com, github.io) are domains whose owner hands
// out names below them; those names behave like main domains too.
const suffixOf = (hostname: string) =>
  getPublicSuffix(hostname, { allowPrivateDomains: true });
const isMainDomain = (hostname: string) =>
  getDomain(hostname, { allowPrivateDomains: true }) === hostname;

/** The main domain a www. site belongs to (www.example.co.uk → example.co.uk), else null. */
export function mainDomainOf(hostname: string): string | null {
  if (!hostname.startsWith('www.')) return null;
  const rest = hostname.slice(4);
  // The second check covers the owner of a private suffix using www. on it.
  return isMainDomain(rest) || getDomain(rest) === rest ? rest : null;
}

/**
 * Lower-cased, punycode hostname, or a problem. Accepts a pasted URL's host
 * only. A main domain becomes its www. address, unless allowRoot is set.
 */
export function checkHostname(
  input: string,
  platformDomain: string,
  { allowRoot = false }: { allowRoot?: boolean } = {},
): { hostname: string } | { problem: HostnameProblem } {
  const raw = input.trim().toLowerCase().replace(/\.$/, '');
  if (raw.includes('*')) return { problem: 'wildcard' };
  if (!raw || /[\s/:?#@\\]/.test(raw)) return { problem: 'invalid' };
  let hostname: string;
  try {
    hostname = new URL(`http://${raw}`).hostname;
  } catch {
    return { problem: 'invalid' };
  }
  const labels = hostname.split('.');
  if (
    hostname.length > 253 ||
    labels.length < 2 ||
    !labels.every((l) => LABEL.test(l)) ||
    /^[0-9]+$/.test(labels[labels.length - 1]) // IP addresses
  )
    return { problem: 'invalid' };
  const root = platformDomain.toLowerCase();
  if (
    hostname === root ||
    hostname.endsWith(`.${root}`) ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost')
  )
    return { problem: 'platform_domain' };
  // Email sending domains may be roots (example.com): DKIM and MX records work there.
  if (allowRoot) return { hostname };
  if (
    suffixOf(hostname) === hostname ||
    (hostname.startsWith('www.') &&
      getPublicSuffix(hostname) === hostname.slice(4))
  )
    return { problem: 'public_suffix' };
  if (!isMainDomain(hostname) || mainDomainOf(hostname)) return { hostname };
  const www = `www.${hostname}`;
  return www.length > 253 ? { problem: 'invalid' } : { hostname: www };
}
