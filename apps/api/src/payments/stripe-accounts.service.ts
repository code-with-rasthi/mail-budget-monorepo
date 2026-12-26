import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Membership } from '../access/access.decorators.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { Prisma, StripeAccount } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { STRIPE_COUNTRIES, type ConnectInput } from './payments.schemas.js';
import { StripeGateway, type StripeWebhookEvent } from './stripe-gateway.js';
import type { StripeState } from './stripe-state.js';

/** Events that can change what an account may do. */
const ACCOUNT_EVENTS = new Set(['account.updated', 'capability.updated']);
const DISCONNECTED = 'account.application.deauthorized';

/** The publication's owner: their Stripe account receives its payments. */
export async function ownerOf(
  db: Pick<Prisma.TransactionClient, 'publicationMember'>,
  publicationId: string,
) {
  const owner = await db.publicationMember.findFirstOrThrow({
    where: { publicationId, role: 'OWNER', status: 'ACTIVE' },
    orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
    select: { userId: true },
  });
  return owner.userId;
}

@Injectable()
export class StripeAccountsService {
  private readonly logger = new Logger(StripeAccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeGateway,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** What the dashboard shows. If Stripe can't be reached, the last known state. */
  async status(publicationId: string) {
    let account = await this.find(await ownerOf(this.prisma, publicationId));
    if (account && this.stripe.available) {
      try {
        account = await this.refresh(account);
      } catch {
        this.logger.warn('Showing the last known Stripe state');
      }
    }
    const connected = account && account.status !== 'CLOSED' ? account : null;
    return {
      available: this.stripe.available,
      status: connected?.status ?? 'NOT_CONNECTED',
      informationDue: connected?.informationDue ?? false,
      country: connected?.country ?? null,
      countries: STRIPE_COUNTRIES,
    };
  }

  async payout({ publicationId, userId }: Membership) {
    // Ownership may have changed since the permission check.
    if ((await ownerOf(this.prisma, publicationId)) !== userId)
      throw apiError(403, 'forbidden', 'Only the Owner can see payouts');
    const account = await this.find(userId);
    if (!this.stripe.available || !account || account.status === 'CLOSED')
      return { payout: null, balance: [] };
    return this.stripe.readPayout(account.stripeAccountId);
  }

  /** Asks Stripe now, and fails if it can't be reached. */
  async isReady(publicationId: string) {
    return (await this.readyAccount(publicationId)) !== null;
  }

  /** The Stripe account that takes this publication's payments now, or null. */
  async readyAccount(publicationId: string) {
    const account = await this.find(await ownerOf(this.prisma, publicationId));
    const ready = account && (await this.refresh(account)).status === 'READY';
    return ready ? account.stripeAccountId : null;
  }

  /** Starts onboarding on Stripe's page, or continues it with the same account. */
  async connect({ publicationId, userId }: Membership, input: ConnectInput) {
    if ((await ownerOf(this.prisma, publicationId)) !== userId)
      throw apiError(403, 'forbidden', 'Only the Owner can connect Stripe');
    const account = await this.openAccount(userId, input.country);
    const page = (stripe: 'return' | 'refresh') => {
      const url = new URL(
        '/dashboard/paid-plans',
        this.config.get('WEB_ORIGIN', { infer: true }),
      );
      url.searchParams.set('stripe', stripe);
      if (input.planId) url.searchParams.set('plan', input.planId);
      return url.toString();
    };
    return {
      url: await this.stripe.onboardingLink(account.stripeAccountId, {
        returnUrl: page('return'),
        refreshUrl: page('refresh'),
      }),
    };
  }

  async handleEvent(event: StripeWebhookEvent) {
    if (!event.account) return;
    const disconnected = event.type === DISCONNECTED;
    if (!disconnected && !ACCOUNT_EVENTS.has(event.type)) return;
    const account = await this.prisma.stripeAccount.findUnique({
      where: { stripeAccountId: event.account },
    });
    if (!account) return;
    // A disconnected account can't be read any more.
    if (disconnected)
      await this.save(account, new Date(), {
        status: 'CLOSED',
        informationDue: false,
      });
    else await this.refresh(account);
  }

  private find(userId: string) {
    return this.prisma.stripeAccount.findUnique({ where: { userId } });
  }

  private async openAccount(userId: string, country?: string) {
    const existing = await this.find(userId);
    if (existing && (await this.refresh(existing)).status !== 'CLOSED')
      return existing;
    if (!country) {
      const message = 'Choose the country you are paid in';
      throw apiError(400, 'country_required', message, [
        { path: 'country', message },
      ]);
    }
    const stripeAccountId = await this.stripe.createAccount(
      userId,
      country,
      ['publinn-connect', userId, country, existing?.stripeAccountId ?? 'first'].join(':'),
    );
    const data = {
      stripeAccountId,
      country,
      status: 'NEEDS_INFORMATION' as const,
      informationDue: true,
      checkedAt: new Date(),
    };
    // Two clicks at once end here with the same account; the first one saves it.
    if (existing)
      await this.prisma.stripeAccount.updateMany({
        where: { userId, stripeAccountId: existing.stripeAccountId },
        data,
      });
    else
      await this.prisma.stripeAccount.createMany({
        data: { userId, ...data },
        skipDuplicates: true,
      });
    return this.prisma.stripeAccount.findUniqueOrThrow({ where: { userId } });
  }

  private async refresh(account: StripeAccount) {
    if (account.status === 'CLOSED') return account;
    const askedAt = new Date();
    const state = await this.stripe.readState(account.stripeAccountId);
    return this.save(account, askedAt, state);
  }

  /** An answer to an earlier question never replaces a later one. */
  private async save(account: StripeAccount, askedAt: Date, state: StripeState) {
    await this.prisma.stripeAccount.updateMany({
      where: {
        stripeAccountId: account.stripeAccountId,
        checkedAt: { lte: askedAt },
        status: { not: 'CLOSED' },
      },
      data: { ...state, checkedAt: askedAt },
    });
    return this.prisma.stripeAccount.findUniqueOrThrow({
      where: { userId: account.userId },
    });
  }
}
