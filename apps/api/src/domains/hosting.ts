import { randomUUID } from 'node:crypto';

/**
 * Where writers' own website domains are hosted. Production uses Cloudflare
 * for SaaS: the writer adds one CNAME, then Cloudflare proves control of the
 * domain and issues its certificate over HTTP on its own. Development without
 * Cloudflare settings uses a simulator that verifies on the first check.
 */
export interface HostedDomain {
  id: string;
  state: 'pending' | 'active' | 'failed';
  /** Optional TXT record that proves ownership when the CNAME alone isn't enough. */
  ownership: { name: string; value: string } | null;
  /** Problems Cloudflare reports, in its own words. */
  errors: string[];
}

export interface DomainHosting {
  readonly simulated: boolean;
  create(hostname: string): Promise<HostedDomain>;
  /** Current state; null when the provider no longer knows the domain. */
  get(id: string): Promise<HostedDomain | null>;
  /** Asks the provider to try validation again now instead of on its backoff schedule. */
  retry(id: string): Promise<HostedDomain | null>;
  remove(id: string): Promise<void>;
}

export class DomainTakenError extends Error {}

/** The subset of Cloudflare's custom hostname object used here. */
export interface CloudflareCustomHostname {
  id: string;
  status: string;
  ssl?: { status?: string; validation_errors?: { message?: string }[] } | null;
  verification_errors?: string[] | null;
  ownership_verification?: {
    type?: string;
    name?: string;
    value?: string;
  } | null;
}

const FAILED_STATUSES = new Set([
  'blocked',
  'pending_blocked',
  'moved',
  'deleted',
  'pending_deletion',
]);

/** Live only when both the hostname and its certificate are active. */
export function fromCloudflare(h: CloudflareCustomHostname): HostedDomain {
  const ssl = h.ssl?.status ?? '';
  const state =
    h.status === 'active' && ssl === 'active'
      ? 'active'
      : FAILED_STATUSES.has(h.status) ||
          ssl.endsWith('_timed_out') ||
          ssl === 'expired' ||
          ssl === 'deleted'
        ? 'failed'
        : 'pending';
  const o = h.ownership_verification;
  return {
    id: h.id,
    state,
    ownership:
      o?.type === 'txt' && o.name && o.value
        ? { name: o.name, value: o.value }
        : null,
    errors: [
      ...(h.verification_errors ?? []),
      ...(h.ssl?.validation_errors ?? []).flatMap((e) =>
        e.message ? [e.message] : [],
      ),
    ],
  };
}

// Cloudflare's error code for a hostname already added to some SaaS zone.
const DUPLICATE_HOSTNAME = 1406;

export class CloudflareHosting implements DomainHosting {
  readonly simulated = false;
  private readonly base: string;

  constructor(
    private readonly token: string,
    zoneId: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.base = `https://api.cloudflare.com/client/v4/zones/${zoneId}/custom_hostnames`;
  }

  async create(hostname: string) {
    const res = await this.call('POST', '', {
      hostname,
      ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
    });
    if (!res.ok) {
      if (res.codes.includes(DUPLICATE_HOSTNAME)) throw new DomainTakenError();
      throw res.error;
    }
    return fromCloudflare(res.result);
  }

  async get(id: string) {
    const res = await this.call('GET', `/${id}`);
    if (res.status === 404) return null;
    if (!res.ok) throw res.error;
    return fromCloudflare(res.result);
  }

  async retry(id: string) {
    // A PATCH with the same SSL settings restarts validation (Cloudflare's documented way).
    const res = await this.call('PATCH', `/${id}`, {
      ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw res.error;
    return fromCloudflare(res.result);
  }

  async remove(id: string) {
    const res = await this.call('DELETE', `/${id}`);
    if (!res.ok && res.status !== 404) throw res.error;
  }

  private async call(method: string, path: string, body?: unknown) {
    const res = await this.fetchImpl(this.base + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => null)) as {
      success?: boolean;
      errors?: { code?: number; message?: string }[];
      result?: CloudflareCustomHostname;
    } | null;
    const ok = res.ok && data?.success === true && !!data.result;
    const errors = data?.errors ?? [];
    return {
      ok,
      status: res.status,
      result: data?.result as CloudflareCustomHostname,
      codes: errors.flatMap((e) => (e.code ? [e.code] : [])),
      error: new Error(
        `Cloudflare ${method} custom hostname failed (${res.status}): ` +
          (errors.map((e) => `${e.code} ${e.message}`).join('; ') ||
            'no details'),
      ),
    };
  }
}

/** Development stand-in: pending when added, active from the first check. */
export class SimulatedHosting implements DomainHosting {
  readonly simulated = true;

  create() {
    const id = `simulated-${randomUUID()}`;
    return Promise.resolve<HostedDomain>({
      id,
      state: 'pending',
      ownership: null,
      errors: [],
    });
  }

  get(id: string) {
    if (!id.startsWith('simulated-')) return Promise.resolve(null);
    return Promise.resolve<HostedDomain>({
      id,
      state: 'active',
      ownership: null,
      errors: [],
    });
  }

  retry(id: string) {
    return this.get(id);
  }

  remove() {
    return Promise.resolve();
  }
}
