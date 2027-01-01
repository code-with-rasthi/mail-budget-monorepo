import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { apiError } from '../common/errors.js';
import { checkHostname, HOSTNAME_MESSAGES } from '../domains/hostname.js';
import { Prisma, type DomainStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import { EmailConfig } from './email.config.js';
import type { SenderIdentities, SenderIdentity } from './sender-identities.js';

/** A DNS record for sending from the writer's domain, with what we last saw of it. */
export interface SendingRecord {
  type: 'CNAME' | 'MX' | 'TXT';
  name: string;
  value: string;
  priority?: number;
  /** dkim: required. bounce: recommended (aligns SPF). dmarc: recommended, we can't check it. */
  purpose: 'dkim' | 'bounce' | 'dmarc';
  status: 'pending' | 'verified' | 'failed' | 'unchecked';
}

export interface Sender {
  name: string;
  address: string;
  replyTo: string | null;
  /** From the publication's own verified domain, not the platform's. */
  own: boolean;
}

const SELECT = {
  id: true,
  hostname: true,
  status: true,
  dnsRecords: true,
  lastError: true,
  verifiedAt: true,
  lastCheckedAt: true,
  createdAt: true,
} satisfies Prisma.DomainSelect;
type Row = Prisma.DomainGetPayload<{ select: typeof SELECT }>;

const MINUTE = 60_000;
const PENDING_RECHECK = MINUTE;
const VERIFIED_RECHECK = 6 * 60 * MINUTE;
// SES stops looking for DKIM records after 72 hours; a check after that restarts it.
const GIVE_UP_AFTER = 3 * 24 * 60 * MINUTE;

const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

const MESSAGES = {
  waiting:
    'Waiting for the DKIM records. DNS changes usually show up within an hour, sometimes up to 24 hours.',
  failed:
    'We couldn’t find the DKIM records. Check the three CNAME records, then select Check now.',
  stopped:
    'The DKIM records are gone, so newsletters are sent from your free address again. Add the records back, then select Check now.',
  gone: 'This domain was removed from our email provider. Remove it here and add it again.',
};

/**
 * A publication's own sending domain. The writer enters the address they want to send
 * from (hello@example.com); we register example.com with SES and show the DNS records.
 * Once DKIM is verified, newsletters go out From that address, signed by their domain.
 * Until then, and whenever it stops being verified, they use <slug>@<newsletter domain>.
 */
@Injectable()
export class SenderDomainsService {
  private readonly logger = new Logger(SenderDomainsService.name);
  private readonly identities: SenderIdentities | null;
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: EmailConfig,
    private readonly publinnPlans: PublinnPlansService,
  ) {
    this.identities = config.identities;
  }

  @Interval(MINUTE)
  scheduledSweep() {
    if (this.config.mode !== 'test' && this.identities) return this.sweep();
  }

  async list(publicationId: string) {
    const [row, sender] = await Promise.all([
      this.prisma.domain.findFirst({
        where: { publicationId, purpose: 'SENDING' },
        select: SELECT,
      }),
      this.senderFor(publicationId),
    ]);
    const settings = await this.prisma.emailSettings.findUnique({
      where: { publicationId },
      select: { fromEmail: true },
    });
    return {
      available: this.identities !== null,
      simulated: this.identities?.simulated ?? false,
      platformAddress: await this.platformAddress(publicationId),
      sender,
      domain: row ? this.view(row, settings?.fromEmail ?? null) : null,
    };
  }

  /** Starts sending from `address`: registers its domain with SES. */
  async add(publicationId: string, input: string) {
    const identities = this.requireIdentities();
    await this.publinnPlans.requireFeature(publicationId, 'ownSendingDomain');
    const { local, domain } = this.parseAddress(input);
    const existing = await this.prisma.domain.findFirst({
      where: { publicationId, purpose: 'SENDING' },
      select: { id: true },
    });
    if (existing)
      throw apiError(
        409,
        'domain_limit',
        'This publication already has a sending domain. Remove it before adding another.',
      );
    if (
      await this.prisma.domain.findUnique({
        where: { hostname_purpose: { hostname: domain, purpose: 'SENDING' } },
        select: { id: true },
      })
    )
      throw this.taken();

    const address = `${local}@${domain}`;
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Claim the hostname before calling SES. A provider failure rolls back the claim.
        const created = await tx.domain.create({
          data: {
            publicationId,
            hostname: domain,
            purpose: 'SENDING',
            status: 'PENDING',
          },
          select: { id: true },
        });
        let identity: SenderIdentity;
        try {
          identity = await identities.create(domain, publicationId);
        } catch (err) {
          this.logger.error(`Couldn't register ${domain} with SES: ${String(err)}`);
          throw this.unreachable();
        }
        const now = new Date();
        const updated = await tx.domain.update({
          where: { id: created.id, publicationId },
          data: {
            ...this.state(null, domain, identity, now),
            lastCheckedAt: now,
          },
          select: SELECT,
        });
        await this.saveAddress(tx, publicationId, address);
        return updated;
      }, { timeout: 35_000 });
      return this.view(row, address);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      )
        throw this.taken();
      throw err;
    }
  }

  /** Changes the address on the same domain, e.g. hello@ to news@. */
  async setAddress(publicationId: string, domainId: string, input: string) {
    const row = await this.find(publicationId, domainId);
    const { local, domain } = this.parseAddress(input);
    if (domain !== row.hostname)
      throw apiError(
        400,
        'invalid_address',
        `Use an address at ${row.hostname}, or remove this domain to use another one.`,
        [{ path: 'address', message: `Use an address at ${row.hostname}.` }],
      );
    await this.saveAddress(this.prisma, publicationId, `${local}@${domain}`);
    return this.view(row, `${local}@${domain}`);
  }

  async check(publicationId: string, domainId: string) {
    const row = await this.find(publicationId, domainId);
    const updated = await this.refresh(row);
    const settings = await this.prisma.emailSettings.findUnique({
      where: { publicationId },
      select: { fromEmail: true },
    });
    return this.view(updated, settings?.fromEmail ?? null);
  }

  async remove(publicationId: string, domainId: string) {
    const row = await this.find(publicationId, domainId);
    if (this.identities) {
      try {
        await this.identities.remove(row.hostname);
      } catch (err) {
        this.logger.error(`Couldn't remove ${row.hostname}: ${String(err)}`);
        throw this.unreachable();
      }
    }
    await this.prisma.$transaction([
      this.prisma.domain.delete({ where: { id: row.id } }),
      this.prisma.emailSettings.updateMany({
        where: { publicationId, fromEmail: { endsWith: `@${row.hostname}` } },
        data: { fromEmail: null },
      }),
    ]);
  }

  /**
   * Who a publication's newsletters are From. Its own address only while its domain is
   * verified, so a writer can never send as a domain they haven't proven they control.
   */
  async senderFor(publicationId: string, db: Prisma.TransactionClient = this.prisma): Promise<Sender> {
    const publication = await db.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: {
        name: true,
        slug: true,
        emailSettings: {
          select: { fromName: true, fromEmail: true, replyToEmail: true },
        },
      },
    });
    const settings = publication.emailSettings;
    const name = settings?.fromName.trim() || publication.name;
    const own = settings?.fromEmail ?? null;
    const ownDomain = own?.split('@')[1];
    const verified =
      ownDomain &&
      (await db.domain.findFirst({
        where: {
          publicationId,
          purpose: 'SENDING',
          hostname: ownDomain,
          status: 'VERIFIED',
        },
        select: { id: true },
      }));
    return verified
      ? {
          name,
          address: own!,
          replyTo: settings?.replyToEmail ?? null,
          own: true,
        }
      : {
          name,
          address: `${publication.slug}@${this.config.newsletterDomain}`,
          replyTo: settings?.replyToEmail ?? null,
          own: false,
        };
  }

  async sweep(now = new Date()) {
    if (this.sweeping || !this.identities) return;
    this.sweeping = true;
    try {
      const due = await this.prisma.domain.findMany({
        where: {
          purpose: 'SENDING',
          OR: [
            {
              status: 'PENDING',
              createdAt: { gt: new Date(now.getTime() - GIVE_UP_AFTER) },
              lastCheckedAt: { lt: new Date(now.getTime() - PENDING_RECHECK) },
            },
            {
              status: 'VERIFIED',
              lastCheckedAt: { lt: new Date(now.getTime() - VERIFIED_RECHECK) },
            },
          ],
        },
        orderBy: { lastCheckedAt: 'asc' },
        take: 50,
        select: SELECT,
      });
      for (const row of due) {
        try {
          await this.refresh(row, now);
        } catch (err) {
          this.logger.warn(`Check of ${row.hostname} failed: ${String(err)}`);
        }
      }
    } finally {
      this.sweeping = false;
    }
  }

  private async refresh(row: Row, now = new Date()): Promise<Row> {
    const identities = this.requireIdentities();
    let identity: SenderIdentity | null;
    try {
      identity = await identities.get(row.hostname);
    } catch (err) {
      this.logger.error(`Couldn't check ${row.hostname}: ${String(err)}`);
      throw this.unreachable();
    }
    return this.prisma.domain.update({
      where: { id: row.id },
      data: {
        ...this.state(row, row.hostname, identity, now),
        lastCheckedAt: now,
      },
      select: SELECT,
    });
  }

  private state(
    row: Row | null,
    domain: string,
    identity: SenderIdentity | null,
    now: Date,
  ) {
    let status: DomainStatus;
    let lastError: string | null;
    if (!identity) {
      status = 'FAILED';
      lastError = MESSAGES.gone;
    } else if (identity.verified) {
      status = 'VERIFIED';
      lastError = null;
    } else if (row?.status === 'VERIFIED') {
      status = 'FAILED';
      lastError = MESSAGES.stopped;
    } else if (identity.dkim === 'failed') {
      status = 'FAILED';
      lastError = MESSAGES.failed;
    } else {
      status = 'PENDING';
      lastError = MESSAGES.waiting;
    }
    return {
      status,
      lastError,
      verifiedAt:
        status === 'VERIFIED'
          ? (row?.verifiedAt ?? now)
          : (row?.verifiedAt ?? null),
      ...(identity
        ? {
            dnsRecords: this.records(
              domain,
              identity,
            ) as unknown as Prisma.InputJsonValue,
          }
        : {}),
    };
  }

  private records(domain: string, identity: SenderIdentity): SendingRecord[] {
    const region = this.identities?.region ?? 'local';
    return [
      ...identity.dkimTokens.map((token): SendingRecord => ({
        type: 'CNAME',
        name: `${token}._domainkey.${domain}`,
        value: `${token}.dkim.amazonses.com`,
        purpose: 'dkim',
        status: identity.dkim,
      })),
      {
        type: 'MX',
        name: `mail.${domain}`,
        value: `feedback-smtp.${region}.amazonses.com`,
        priority: 10,
        purpose: 'bounce',
        status: identity.mailFrom,
      },
      {
        type: 'TXT',
        name: `mail.${domain}`,
        value: 'v=spf1 include:amazonses.com ~all',
        purpose: 'bounce',
        status: identity.mailFrom,
      },
      {
        type: 'TXT',
        name: `_dmarc.${domain}`,
        value: 'v=DMARC1; p=none;',
        purpose: 'dmarc',
        status: 'unchecked',
      },
    ];
  }

  private view(row: Row, fromEmail: string | null) {
    const { dnsRecords, ...rest } = row;
    return {
      ...rest,
      address:
        fromEmail && fromEmail.endsWith(`@${row.hostname}`) ? fromEmail : null,
      dnsRecords: (dnsRecords as SendingRecord[] | null) ?? [],
    };
  }

  private parseAddress(input: string) {
    const value = input.trim().toLowerCase();
    const at = value.lastIndexOf('@');
    const local = at > 0 ? value.slice(0, at) : '';
    const invalid = (message: string) =>
      apiError(400, 'invalid_address', message, [{ path: 'address', message }]);
    if (!LOCAL_PART.test(local) || local.includes('..'))
      throw invalid(
        'Enter the address to send from, such as hello@example.com.',
      );
    const checked = checkHostname(
      value.slice(at + 1),
      this.config.platformDomain,
      { allowRoot: true },
    );
    if ('problem' in checked)
      throw invalid(
        checked.problem === 'platform_domain'
          ? HOSTNAME_MESSAGES.platform_domain
          : 'Enter the address to send from, such as hello@example.com.',
      );
    if (
      checked.hostname === this.config.newsletterDomain ||
      checked.hostname.endsWith(`.${this.config.newsletterDomain}`)
    )
      throw invalid(HOSTNAME_MESSAGES.platform_domain);
    return { local, domain: checked.hostname };
  }

  private async saveAddress(
    tx: Prisma.TransactionClient,
    publicationId: string,
    address: string,
  ) {
    const { name } = await tx.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true },
    });
    await tx.emailSettings.upsert({
      where: { publicationId },
      create: { publicationId, fromName: name, fromEmail: address },
      update: { fromEmail: address },
    });
  }

  private async platformAddress(publicationId: string) {
    const { slug } = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { slug: true },
    });
    return `${slug}@${this.config.newsletterDomain}`;
  }

  private async find(publicationId: string, domainId: string) {
    const row = await this.prisma.domain.findFirst({
      where: { id: domainId, publicationId, purpose: 'SENDING' },
      select: SELECT,
    });
    if (!row) throw apiError(404, 'not_found', 'Domain not found');
    return row;
  }

  private requireIdentities() {
    if (!this.identities)
      throw apiError(
        503,
        'email_unavailable',
        'Email sending is not configured on this server.',
      );
    return this.identities;
  }

  private taken() {
    const message = 'This domain already sends for another publication.';
    return apiError(409, 'domain_taken', message, [
      { path: 'address', message },
    ]);
  }

  private unreachable() {
    // 503, not 502: Cloudflare in front of the API replaces 502s with its own page.
    return apiError(
      503,
      'email_provider_unavailable',
      'We couldn’t reach our email provider. Please try again in a minute.',
    );
  }
}
