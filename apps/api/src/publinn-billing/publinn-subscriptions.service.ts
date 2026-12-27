import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ENDED } from '../publinn-plans/account-billing.js';
import {
  lockBilling,
  PUBLINN_PLANS,
  PublinnPlansService,
  type PublinnPlansSettings,
} from '../publinn-plans/publinn-plans.service.js';
import { PublinnStripe, type PublinnStripeEvent } from './publinn-stripe.js';
import {
  stripeGaveUp,
  type PublinnSubscriptionState,
} from './publinn-subscription-state.js';

const MINUTE = 60_000;
const BATCH = 20;
const DAY = 24 * 60 * MINUTE;
const RETRY = 60 * MINUTE;
/** Stripe allows 30 minutes at the least for its payment page; the rest covers slow answers. */
export const PAGE_OPEN_MS = 35 * MINUTE;

/**
 * Keeps our copy of what owners pay Publinn equal to what Stripe says. Webhooks, the owner
 * coming back and the daily check all end in `sync`, so it doesn't matter which comes first,
 * twice, or never. Works also while plans are switched off, because Stripe goes on charging.
 */
@Injectable()
export class PublinnSubscriptionsService {
  private readonly logger = new Logger(PublinnSubscriptionsService.name);
  private readonly automatic: boolean;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: PublinnStripe,
    private readonly plans: PublinnPlansService,
    @Inject(PUBLINN_PLANS) private readonly settings: PublinnPlansSettings,
    config: ConfigService<Env, true>,
  ) {
    this.automatic = config.get('NODE_ENV', { infer: true }) !== 'test';
  }

  /** The subscription Stripe may still charge for, whether or not it gives a plan. */
  findRunning(userId: string, db: Prisma.TransactionClient = this.prisma) {
    return db.publinnSubscription.findFirst({
      where: { userId, status: { notIn: ENDED } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async handleEvent(event: PublinnStripeEvent) {
    // Events of connected accounts are about readers, never about Publinn's plans.
    if (event.account) return;
    if (event.subscriptionId) await this.sync(event.subscriptionId);
    if (!event.customerId) return;
    const known = await this.prisma.publinnSubscription.findMany({
      where: { stripeCustomerId: event.customerId, status: { notIn: ENDED } },
      select: { stripeSubscriptionId: true },
    });
    for (const { stripeSubscriptionId } of known)
      await this.sync(stripeSubscriptionId);
  }

  /** Reads the subscription from Stripe now and saves it. Safe to repeat, in any order. */
  async sync(id: string): Promise<PublinnSubscriptionState | null> {
    let state = await this.save(id);
    if (!state) return null;
    const { status } = state.copy;
    if (ENDED.includes(status)) return state;
    const saved = await this.find(id);
    if (!saved) return state;

    const why = !saved.userId
      ? 'its account was deleted'
      : stripeGaveUp(state, new Date())
        ? 'its payment failed for good'
        : null;
    if (why) {
      this.logger.warn(`Ending Publinn subscription ${saved.id}: ${why}`);
      await this.stripe.end(id);
      state = await this.save(id);
    } else if (state.newCardId) {
      await this.stripe.useCard(id, state.newCardId);
    }
    return state;
  }

  private async save(id: string) {
    const askedAt = new Date();
    const state = await this.stripe.read(id);
    if (!state) return null;
    const saved = await this.find(id);
    const checkout =
      !saved && z.uuid().safeParse(state.checkoutId).success
        ? await this.prisma.publinnCheckout.findUnique({
            where: { id: state.checkoutId },
          })
        : null;
    const origin = saved ?? checkout;
    // Something else that is sold with the same Stripe account.
    if (!origin) return null;

    const ended = ENDED.includes(state.copy.status);
    // Before saving, so a failure here is tried again.
    if (ended && !saved?.endedAt) await this.stripe.voidOpenInvoices(id);
    if (!state.planId)
      this.logger.error(
        `Publinn subscription ${id} has an unknown product in Stripe. It keeps the plan '${origin.planId}'.`,
      );
    const copy = {
      ...state.copy,
      ...(state.planId && { planId: state.planId }),
      checkedAt: askedAt,
      nextCheckAt: ended ? null : new Date(askedAt.getTime() + DAY),
    };
    await this.prisma.$transaction(async (tx) => {
      const { userId } = origin;
      if (userId) await lockBilling(tx, userId);
      if (checkout) {
        // Skipped when the same message, delivered twice, was saved while we waited.
        await tx.publinnSubscription.createMany({
          data: {
            planId: checkout.planId,
            ...copy,
            userId,
            stripeSubscriptionId: id,
          },
          skipDuplicates: true,
        });
        await tx.publinnCheckout.updateMany({
          where: { id: checkout.id, closedAt: null },
          data: { closedAt: new Date() },
        });
      }
      // An answer to an earlier question never replaces a later one.
      await tx.publinnSubscription.updateMany({
        where: { stripeSubscriptionId: id, checkedAt: { lte: askedAt } },
        data: copy,
      });
    });
    return state;
  }

  @Interval(MINUTE)
  async tick() {
    if (!this.automatic || !this.stripe.available) return;
    try {
      await this.run();
    } catch (error) {
      this.logger.error(`Publinn billing check stopped: ${nameOf(error)}`);
    }
  }

  /**
   * Repairs what a missed message left behind: asks Stripe about every subscription once a
   * day, and about payment pages nobody came back from. Tests pass their own `userId`.
   */
  async run(scope: { userId?: string | null } = {}) {
    if (this.running) return;
    this.running = true;
    try {
      await this.checkSubscriptions(scope);
      await this.checkPages(scope);
    } finally {
      this.running = false;
    }
  }

  private async checkSubscriptions(scope: { userId?: string | null }) {
    const due = await this.prisma.publinnSubscription.findMany({
      where: { ...scope, nextCheckAt: { lte: new Date() } },
      orderBy: { nextCheckAt: 'asc' },
      take: BATCH,
    });
    for (const row of due) {
      // Another server that found the same row stops here. Without success: again in an hour.
      const { count } = await this.prisma.publinnSubscription.updateMany({
        where: { id: row.id, nextCheckAt: row.nextCheckAt },
        data: { nextCheckAt: new Date(Date.now() + RETRY) },
      });
      if (!count) continue;
      try {
        const state = await this.sync(row.stripeSubscriptionId);
        if (!state) this.logger.error(`Stripe doesn’t know ${row.id} any more`);
        if (row.userId) await this.warnIfGiven(row.userId);
      } catch (error) {
        this.logger.warn(`Checking ${row.id} failed: ${nameOf(error)}`);
      }
    }
  }

  private async checkPages(scope: { userId?: string | null }) {
    const left = await this.prisma.publinnCheckout.findMany({
      where: {
        ...scope,
        closedAt: null,
        createdAt: { lt: new Date(Date.now() - PAGE_OPEN_MS - 5 * MINUTE) },
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    for (const { id, stripeSessionId } of left) {
      try {
        if (stripeSessionId) {
          const page = await this.stripe.readPage(stripeSessionId);
          if (page.status === 'complete' && page.subscriptionId)
            await this.sync(page.subscriptionId);
        }
        await this.closeCheckout(id);
      } catch (error) {
        this.logger.warn(`Checking page ${id} failed: ${nameOf(error)}`);
      }
    }
  }

  async closeCheckout(id: string) {
    await this.prisma.publinnCheckout.updateMany({
      where: { id, closedAt: null },
      data: { closedAt: new Date() },
    });
  }

  /** Nobody should pay for what they were given. The command prevents it; this is a second look. */
  private async warnIfGiven(userId: string) {
    const { given, subscription } = await this.plans.account(userId);
    if (given && subscription && !subscription.cancelsAt)
      this.logger.error(
        `Account ${userId} was given the plan '${this.settings.catalog.nameOf(given.planId)}' and still pays for another one. Run set-publinn-plan with --stop-paying.`,
      );
  }

  private find(stripeSubscriptionId: string) {
    return this.prisma.publinnSubscription.findUnique({
      where: { stripeSubscriptionId },
    });
  }
}

/** For logs. Messages from Stripe or the database can quote account details. */
const nameOf = (error: unknown) =>
  error instanceof Error ? error.name : 'unknown';
