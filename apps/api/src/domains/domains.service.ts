import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { Prisma, type DomainStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import { checkForwarding, type Forwarding } from './forwarding.js';
import { checkHostname, HOSTNAME_MESSAGES, mainDomainOf } from './hostname.js';
import {
  CloudflareHosting,
  DomainTakenError,
  SimulatedHosting,
  type DomainHosting,
  type HostedDomain,
} from './hosting.js';

/** A DNS record the writer adds at their domain provider. */
export interface DnsRecord {
  type: 'CNAME' | 'TXT';
  name: string;
  value: string;
  /** routing: required, sends readers to us. ownership: optional, helps when the CNAME alone isn't enough. */
  purpose: 'routing' | 'ownership';
}

const DOMAIN_SELECT = {
  id: true,
  hostname: true,
  status: true,
  dnsRecords: true,
  providerId: true,
  lastError: true,
  verifiedAt: true,
  lastCheckedAt: true,
  createdAt: true,
} satisfies Prisma.DomainSelect;
type DomainRow = Prisma.DomainGetPayload<{ select: typeof DOMAIN_SELECT }>;

const MINUTE = 60_000;
const SWEEP_EVERY = MINUTE;
const PENDING_RECHECK = MINUTE; // how often a waiting domain is asked about
const VERIFIED_RECHECK = 6 * 60 * MINUTE; // a live domain whose CNAME is removed stops serving
const GIVE_UP_AFTER = 7 * 24 * 60 * MINUTE;

const MESSAGES = {
  waiting:
    'Waiting for the CNAME record. DNS changes usually show up within an hour, sometimes up to 24 hours.',
  timedOut:
    'We couldn’t verify this domain within 7 days. Check the CNAME record, then select Check now.',
  stopped:
    'This domain no longer points to Publinn, so your site isn’t served on it. Check the CNAME record, then select Check now.',
  gone: 'This domain was removed from hosting. Remove it here and add it again.',
};

/**
 * Writers' own website domains (news.example.com). Adding one registers it
 * with Cloudflare for SaaS; the writer adds a CNAME to our target and
 * Cloudflare verifies it and issues the certificate. Public sites serve only
 * VERIFIED domains, so this service is what turns a domain on and off. A
 * background sweep keeps checking, so a domain goes live without the writer
 * coming back.
 *
 * A main domain (example.com) is served at www.example.com; the writer forwards
 * the main domain there at their provider. Whether that works is looked up when
 * asked and never stored, so it can't affect a domain's status.
 */
@Injectable()
export class DomainsService {
  private readonly logger = new Logger(DomainsService.name);
  private readonly hosting: DomainHosting | null;
  private readonly platformDomain: string;
  private readonly target: string;
  private readonly sweepEnabled: boolean;
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly publinnPlans: PublinnPlansService,
    config: ConfigService<Env, true>,
  ) {
    this.platformDomain = config.get('SITE_DOMAIN', { infer: true });
    this.target =
      config.get('CUSTOM_DOMAIN_TARGET', { infer: true }) ??
      `sites.${this.platformDomain}`;
    const token = config.get('CLOUDFLARE_API_TOKEN', { infer: true });
    const zone = config.get('CLOUDFLARE_ZONE_ID', { infer: true });
    const env = config.get('NODE_ENV', { infer: true });
    this.hosting =
      token && zone
        ? new CloudflareHosting(token, zone)
        : env === 'production'
          ? null
          : new SimulatedHosting();
    this.sweepEnabled = env !== 'test' && this.hosting !== null;
  }

  @Interval(SWEEP_EVERY)
  scheduledSweep() {
    if (this.sweepEnabled) return this.sweep();
  }

  async list(publicationId: string) {
    const rows = await this.prisma.domain.findMany({
      where: { publicationId, purpose: 'WEBSITE' },
      orderBy: { createdAt: 'asc' },
      select: DOMAIN_SELECT,
    });
    return {
      target: this.target,
      simulated: this.hosting?.simulated ?? false,
      available: this.hosting !== null,
      domains: rows.map((r) => this.view(r)),
    };
  }

  async add(publicationId: string, input: string) {
    const hosting = this.requireHosting();
    await this.publinnPlans.requireFeature(publicationId, 'ownWebsiteDomain');
    const checked = checkHostname(input, this.platformDomain);
    if ('problem' in checked) {
      const message = HOSTNAME_MESSAGES[checked.problem];
      throw apiError(400, 'invalid_domain', message, [
        { path: 'hostname', message },
      ]);
    }
    const { hostname } = checked;
    const mainDomain = mainDomainOf(hostname);
    // One website domain per publication for now: the free subdomain redirects to it.
    const existing = await this.prisma.domain.findFirst({
      where: { publicationId, purpose: 'WEBSITE' },
      select: { id: true },
    });
    if (existing)
      throw apiError(
        409,
        'domain_limit',
        'This publication already has a domain. Remove it before adding another.',
      );
    if (
      await this.prisma.domain.findFirst({
        where: {
          purpose: 'WEBSITE',
          // Main domains like example.co.uk could once be added as they are.
          hostname: { in: mainDomain ? [hostname, mainDomain] : [hostname] },
        },
        select: { id: true },
      })
    )
      throw this.taken();

    let hosted: HostedDomain;
    try {
      hosted = await hosting.create(hostname);
    } catch (err) {
      if (err instanceof DomainTakenError) throw this.taken();
      this.logger.error(`Couldn't add ${hostname}: ${String(err)}`);
      throw this.unreachable();
    }
    try {
      const row = await this.prisma.domain.create({
        data: {
          publicationId,
          hostname,
          purpose: 'WEBSITE',
          status: 'PENDING',
          providerId: hosted.id,
          dnsRecords: this.records(
            hostname,
            hosted,
          ) as unknown as Prisma.InputJsonValue,
          lastError: MESSAGES.waiting,
        },
        select: DOMAIN_SELECT,
      });
      return this.view(row);
    } catch (err) {
      // Lost a race for the same hostname: don't leave it registered with Cloudflare.
      await hosting.remove(hosted.id).catch(() => {});
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      )
        throw this.taken();
      throw err;
    }
  }

  /** "Check now": asks Cloudflare to retry validation and returns the fresh state. */
  async check(publicationId: string, domainId: string) {
    const row = await this.find(publicationId, domainId);
    const updated = await this.refresh(row, {
      retry: row.status !== 'VERIFIED',
    });
    return this.view(updated);
  }

  /** Whether the main domain forwards to the www. site right now. */
  async forwarding(
    publicationId: string,
    domainId: string,
  ): Promise<Forwarding> {
    const { hostname } = await this.find(publicationId, domainId);
    const mainDomain = mainDomainOf(hostname);
    if (!mainDomain)
      throw apiError(404, 'not_found', 'This domain has nothing to forward.');
    if (this.hosting?.simulated) {
      const result = { status: 'working' as const, message: 'Working.' };
      return { http: result, https: result };
    }
    return checkForwarding(mainDomain, hostname);
  }

  async remove(publicationId: string, domainId: string) {
    const row = await this.find(publicationId, domainId);
    if (row.providerId && this.hosting) {
      try {
        await this.hosting.remove(row.providerId);
      } catch (err) {
        this.logger.error(`Couldn't remove ${row.hostname}: ${String(err)}`);
        throw this.unreachable();
      }
    }
    await this.prisma.domain.delete({ where: { id: row.id } });
  }

  /** Re-checks waiting domains every minute and live ones every few hours. */
  async sweep(now = new Date()) {
    if (this.sweeping || !this.hosting) return;
    this.sweeping = true;
    try {
      const due = await this.prisma.domain.findMany({
        where: {
          purpose: 'WEBSITE',
          providerId: { not: null },
          OR: [
            {
              status: { not: 'VERIFIED' },
              createdAt: { gt: new Date(now.getTime() - GIVE_UP_AFTER) },
              OR: [
                { lastCheckedAt: null },
                {
                  lastCheckedAt: {
                    lt: new Date(now.getTime() - PENDING_RECHECK),
                  },
                },
              ],
            },
            {
              status: 'PENDING',
              createdAt: { lte: new Date(now.getTime() - GIVE_UP_AFTER) },
            },
            {
              status: 'VERIFIED',
              OR: [
                { lastCheckedAt: null },
                {
                  lastCheckedAt: {
                    lt: new Date(now.getTime() - VERIFIED_RECHECK),
                  },
                },
              ],
            },
          ],
        },
        orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
        take: 50,
        select: DOMAIN_SELECT,
      });
      for (const row of due) {
        try {
          await this.refresh(row, { retry: false, now });
        } catch (err) {
          this.logger.warn(`Check of ${row.hostname} failed: ${String(err)}`);
        }
      }
    } finally {
      this.sweeping = false;
    }
  }

  private async refresh(
    row: DomainRow,
    { retry, now = new Date() }: { retry: boolean; now?: Date },
  ): Promise<DomainRow> {
    const hosting = this.requireHosting();
    if (!row.providerId) return row;
    let hosted: HostedDomain | null;
    try {
      hosted = retry
        ? await hosting.retry(row.providerId)
        : await hosting.get(row.providerId);
    } catch (err) {
      this.logger.error(`Couldn't check ${row.hostname}: ${String(err)}`);
      throw this.unreachable();
    }
    const next = this.nextState(row, hosted, now);
    return this.prisma.domain.update({
      where: { id: row.id },
      data: {
        status: next.status,
        lastError: next.lastError,
        lastCheckedAt: now,
        verifiedAt:
          next.status === 'VERIFIED' ? (row.verifiedAt ?? now) : row.verifiedAt,
        ...(hosted
          ? {
              dnsRecords: this.records(
                row.hostname,
                hosted,
              ) as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
      select: DOMAIN_SELECT,
    });
  }

  private nextState(
    row: DomainRow,
    hosted: HostedDomain | null,
    now: Date,
  ): { status: DomainStatus; lastError: string | null } {
    if (!hosted) return { status: 'FAILED', lastError: MESSAGES.gone };
    if (hosted.state === 'active')
      return { status: 'VERIFIED', lastError: null };
    const detail = hosted.errors[0] ?? null;
    if (row.status === 'VERIFIED' || hosted.state === 'failed')
      return {
        status: 'FAILED',
        lastError:
          row.status === 'VERIFIED'
            ? MESSAGES.stopped
            : (detail ?? MESSAGES.timedOut),
      };
    if (now.getTime() - row.createdAt.getTime() > GIVE_UP_AFTER)
      return { status: 'FAILED', lastError: MESSAGES.timedOut };
    return { status: 'PENDING', lastError: detail ?? MESSAGES.waiting };
  }

  private records(hostname: string, hosted: HostedDomain): DnsRecord[] {
    return [
      { type: 'CNAME', name: hostname, value: this.target, purpose: 'routing' },
      ...(hosted.ownership
        ? [
            {
              type: 'TXT' as const,
              name: hosted.ownership.name,
              value: hosted.ownership.value,
              purpose: 'ownership' as const,
            },
          ]
        : []),
    ];
  }

  private view(row: DomainRow) {
    const { providerId: _providerId, dnsRecords, ...rest } = row;
    return {
      ...rest,
      url: `https://${row.hostname}`,
      /** Set for www. sites: the main domain the writer should forward here. */
      mainDomain: mainDomainOf(row.hostname),
      dnsRecords: (dnsRecords as DnsRecord[] | null) ?? [],
    };
  }

  private async find(publicationId: string, domainId: string) {
    const row = await this.prisma.domain.findFirst({
      where: { id: domainId, publicationId, purpose: 'WEBSITE' },
      select: DOMAIN_SELECT,
    });
    if (!row) throw apiError(404, 'not_found', 'Domain not found');
    return row;
  }

  private requireHosting(): DomainHosting {
    if (!this.hosting)
      throw apiError(
        503,
        'domains_unavailable',
        'Custom domains are not configured on this server.',
      );
    return this.hosting;
  }

  private taken() {
    return apiError(
      409,
      'domain_taken',
      'This domain is already connected to a publication.',
      [
        {
          path: 'hostname',
          message: 'This domain is already connected to a publication.',
        },
      ],
    );
  }

  private unreachable() {
    // 503, not 502: Cloudflare in front of the API replaces 502s with its own page, which the
    // browser can't read (no CORS headers), so the writer would only see "couldn't reach".
    return apiError(
      503,
      'hosting_unavailable',
      'We couldn’t reach our hosting provider. Please try again in a minute.',
    );
  }
}
