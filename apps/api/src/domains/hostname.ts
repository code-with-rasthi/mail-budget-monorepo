/**
 * Checks a writer's custom website domain before anything is sent to
 * Cloudflare. Only subdomains (news.example.com) are accepted: a root domain
 * can't hold the CNAME record that Cloudflare for SaaS relies on.
 */
export type HostnameProblem =
  'invalid' | 'root_domain' | 'platform_domain' | 'wildcard';

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

export const HOSTNAME_MESSAGES: Record<HostnameProblem, string> = {
  invalid:
    'Enter a domain such as news.example.com, without https://, a port or a path.',
  root_domain:
    'Use a subdomain such as www.example.com or news.example.com. Root domains like example.com aren’t supported yet.',
  platform_domain:
    'This address is part of Mail Budget. Enter a domain you own instead.',
  wildcard: 'Wildcard domains aren’t supported. Enter one exact domain.',
};

/** Lower-cased, punycode hostname, or a problem. Accepts a pasted URL's host only. */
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
  if (labels.length < 3 && !allowRoot) return { problem: 'root_domain' };
  return { hostname };
}
