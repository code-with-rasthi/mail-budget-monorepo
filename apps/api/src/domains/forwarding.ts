import { Resolver } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import ipaddr from 'ipaddr.js';

/**
 * Checks whether a writer's main domain (example.com) forwards to their site
 * (www.example.com). The writer sets this up at their domain provider; we only
 * look. http:// and https:// are separate results because a provider may
 * support just one.
 *
 * The hostname is a stranger's input that our server connects to, so:
 * - only ports 80 and 443, and only public addresses (IPv4 and IPv6);
 * - the connection goes to the very address that was checked, so DNS can't
 *   answer differently in between;
 * - redirects are read, never followed, and the body is dropped unread;
 * - everything is bounded by one short timeout.
 */
export interface ForwardingResult {
  status: 'working' | 'not_working';
  /** For the writer, in plain words. */
  message: string;
}
export interface Forwarding {
  http: ForwardingResult;
  https: ForwardingResult;
}

type Scheme = 'http' | 'https';
export interface ProbeAnswer {
  status: number;
  location: string | null;
}
/** Where a redirect points: the site, the same main domain on the other scheme, or elsewhere. */
type Outcome =
  | { kind: 'site'; temporary: boolean; insecure: boolean }
  | { kind: 'other_scheme' }
  | { kind: 'elsewhere'; host: string }
  | { kind: 'no_redirect' }
  | { kind: 'unreachable' };

const TIMEOUT = 5_000;
const MAX_ADDRESSES = 2;

/** True only for ordinary internet addresses: not private, loopback, link-local or metadata. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.parse(address);
  if (ip.range() !== 'unicast') return false;
  // Global IPv6 is 2000::/3; this also drops IPv4 embedded in other prefixes.
  return (
    ip.kind() === 'ipv4' || ((ip as ipaddr.IPv6).parts[0] & 0xe000) === 0x2000
  );
}

async function resolve(hostname: string): Promise<string[]> {
  const resolver = new Resolver({ timeout: 2_000, tries: 2 });
  const answers = await Promise.allSettled([
    resolver.resolve4(hostname),
    resolver.resolve6(hostname),
  ]);
  return answers.flatMap((a) => (a.status === 'fulfilled' ? a.value : []));
}

/** One GET to a fixed address, returning the status and Location header only. */
export function probe(
  scheme: Scheme,
  hostname: string,
  address: string,
  signal: AbortSignal,
  port = scheme === 'https' ? 443 : 80, // overridden by tests only
): Promise<ProbeAnswer> {
  return new Promise((done, fail) => {
    const req = (scheme === 'https' ? https : http).request(
      {
        host: address, // an IP, so nothing is looked up again
        port,
        servername: hostname,
        path: '/',
        headers: { Host: hostname, 'User-Agent': 'forwarding-check' },
        agent: false,
        signal,
      },
      (res) => {
        done({
          status: res.statusCode ?? 0,
          location: res.headers.location ?? null,
        });
        res.on('error', () => {});
        res.destroy();
      },
    );
    req.on('error', fail);
    req.end();
  });
}

function read(
  answer: ProbeAnswer,
  scheme: Scheme,
  mainDomain: string,
  site: string,
): Outcome {
  if (![301, 302, 303, 307, 308].includes(answer.status) || !answer.location)
    return { kind: 'no_redirect' };
  let to: URL;
  try {
    to = new URL(answer.location, `${scheme}://${mainDomain}/`);
  } catch {
    return { kind: 'no_redirect' };
  }
  const web = to.protocol === 'http:' || to.protocol === 'https:';
  if (web && to.host === site)
    return {
      kind: 'site',
      temporary: answer.status !== 301 && answer.status !== 308,
      insecure: to.protocol === 'http:',
    };
  if (web && to.host === mainDomain && to.protocol !== `${scheme}:`)
    return { kind: 'other_scheme' };
  return { kind: 'elsewhere', host: to.host || to.protocol };
}

function describe(
  outcome: Outcome,
  other: Outcome,
  scheme: Scheme,
  mainDomain: string,
  site: string,
): ForwardingResult {
  const working = (message: string): ForwardingResult => ({
    status: 'working',
    message,
  });
  const broken = (message: string): ForwardingResult => ({
    status: 'not_working',
    message,
  });
  switch (outcome.kind) {
    case 'site':
      if (outcome.insecure)
        return working(
          `Working, but it forwards to http://. Forward to https://${site} instead.`,
        );
      if (outcome.temporary)
        return working(
          'Working as a temporary redirect. Choose permanent (301) if your provider offers it.',
        );
      return working('Working.');
    case 'other_scheme':
      // example.com → https://example.com → the site: fine when the second step works.
      return other.kind === 'site'
        ? describe(other, outcome, scheme, mainDomain, site)
        : broken(
            `It forwards to ${mainDomain} itself, which doesn’t reach your site.`,
          );
    case 'elsewhere':
      return broken(`It forwards to ${outcome.host} instead of ${site}.`);
    case 'no_redirect':
      return broken(
        'The address answers, but doesn’t forward. If your provider offers masking, turn it off.',
      );
    case 'unreachable':
      return broken(
        scheme === 'https'
          ? 'No secure answer yet. Some providers may not support forwarding from https://.'
          : 'No answer yet. New forwarding can take a while to start working.',
      );
  }
}

/** Never throws: whatever goes wrong is part of the result. */
export async function checkForwarding(
  mainDomain: string,
  site: string,
  deps: {
    resolve: (hostname: string) => Promise<string[]>;
    probe: typeof probe;
  } = { resolve, probe },
): Promise<Forwarding> {
  const addresses = await deps.resolve(mainDomain).catch(() => []);
  if (!addresses.length)
    return both(
      `${mainDomain} doesn’t point anywhere yet. Set up forwarding at your domain provider.`,
    );
  // One bad address is enough to refuse: no honest forwarding setup has any.
  if (!addresses.every(isPublicAddress))
    return both(
      `${mainDomain} points to a private address. Set up forwarding at your domain provider.`,
    );

  const outcomeOf = async (scheme: Scheme): Promise<Outcome> => {
    const signal = AbortSignal.timeout(TIMEOUT);
    for (const address of addresses.slice(0, MAX_ADDRESSES)) {
      try {
        const answer = await deps.probe(scheme, mainDomain, address, signal);
        return read(answer, scheme, mainDomain, site);
      } catch {
        // Try the next address, until the shared timeout ends them all.
      }
    }
    return { kind: 'unreachable' };
  };
  const [overHttp, overHttps] = await Promise.all([
    outcomeOf('http'),
    outcomeOf('https'),
  ]);
  return {
    http: describe(overHttp, overHttps, 'http', mainDomain, site),
    https: describe(overHttps, overHttp, 'https', mainDomain, site),
  };
}

function both(message: string): Forwarding {
  const result: ForwardingResult = { status: 'not_working', message };
  return { http: result, https: result };
}
