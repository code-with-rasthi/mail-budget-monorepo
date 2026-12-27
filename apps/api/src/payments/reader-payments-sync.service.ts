import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { Prisma, type ReaderSubscriptionStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReaderPaymentsService } from './reader-payments.service.js';
import { ENDED_STATUSES } from './reader-subscription-state.js';
import { ReaderSubscriptionsService } from './reader-subscriptions.service.js';
import { StripeGateway } from './stripe-gateway.js';

const MINUTE = 60_000;
const BATCH = 20;
const CLAIM_MS = 10 * MINUTE;
export const SYNC_INTERVAL_MS = 24 * 60 * MINUTE;
export const SYNC_RETRY_MS = 60 * MINUTE;
/** Keep checking ended subscriptions daily this long to catch late refunds or adjustments. */
export const ENDED_SYNC_DAYS = 30;

type Claimed = { id: string; stripeAccountId: string; stripeSubscriptionId: string };

/** For logs. Stripe or database messages can quote account details, so only the code is safe. */
function errorCode(error: unknown): string {
  const source = error instanceof HttpException ? error.getResponse() : error;
  const { code } = (source ?? {}) as { code?: unknown };
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.name : 'unknown';
}

/** When to check this subscription again, or null once it is long ended. */
export function nextCheckAtFor(
  subscription: { status: ReaderSubscriptionStatus; endedAt: Date | null },
  now: Date,
  intervalMs = SYNC_INTERVAL_MS,
): Date | null {
  if (ENDED_STATUSES.includes(subscription.status)) {
    const { endedAt } = subscription;
    if (!endedAt || now.getTime() - endedAt.getTime() >= ENDED_SYNC_DAYS * SYNC_INTERVAL_MS) return null;
  }
  return new Date(now.getTime() + intervalMs);
}

/**
 * Re-checks reader subscriptions and their payments with Stripe once a day, so missed
 * webhooks are caught and existing subscriptions import their past payments on their own.
 */
@Injectable()
export class ReaderPaymentsSyncService {
  private readonly logger = new Logger(ReaderPaymentsSyncService.name);
  private readonly automatic: boolean;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeGateway,
    private readonly subscriptions: ReaderSubscriptionsService,
    private readonly payments: ReaderPaymentsService,
    config: ConfigService<Env, true>,
  ) {
    this.automatic = config.get('NODE_ENV', { infer: true }) !== 'test';
  }

  @Interval(MINUTE)
  async tick() {
    if (!this.automatic || !this.stripe.available) return;
    try {
      await this.run();
    } catch (error) {
      this.logger.error(`Reader payments sync stopped: ${errorCode(error)}`);
    }
  }

  /** One pass over due subscriptions. Tests may pass `publicationId` to avoid touching other rows. */
  async run(scope?: { publicationId?: string }): Promise<{ synced: number; failed: number }> {
    const result = { synced: 0, failed: 0 };
    if (this.running || !this.stripe.available) return result;
    this.running = true;
    try {
      const seen = new Set<string>();
      for (let i = 0; i < BATCH; i++) {
        const now = new Date();
        const leaseUntil = new Date(now.getTime() + CLAIM_MS);
        const row = await this.claimOne(now, leaseUntil, seen, scope?.publicationId);
        if (!row) break;
        seen.add(row.id);
        try {
          const account = await this.prisma.stripeAccount.findUnique({
            where: { stripeAccountId: row.stripeAccountId },
            select: { status: true },
          });
          if (!account || account.status === 'CLOSED') {
            await this.setNextCheckAt(row.id, leaseUntil, null);
            continue;
          }
          await this.subscriptions.sync(row.stripeAccountId, row.stripeSubscriptionId);
          await this.payments.sync(row.stripeAccountId, row.stripeSubscriptionId);
          await this.scheduleNext(row.id, leaseUntil, SYNC_INTERVAL_MS);
          result.synced++;
        } catch (error) {
          this.logger.warn(`Reader subscription ${row.id} sync failed: ${errorCode(error)}`);
          await this.scheduleNext(row.id, leaseUntil, SYNC_RETRY_MS).catch((failure) => {
            this.logger.error(`Reader subscription ${row.id}: couldn't save the retry time: ${errorCode(failure)}`);
          });
          result.failed++;
        }
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  /** Claims one due row so no transaction stays open during Stripe calls. */
  private async claimOne(now: Date, leaseUntil: Date, seen: ReadonlySet<string>, publicationId?: string) {
    const scope = publicationId ? Prisma.sql`AND publication_id = ${publicationId}::uuid` : Prisma.empty;
    const skip = seen.size
      ? Prisma.sql`AND id NOT IN (${Prisma.join([...seen].map((id) => Prisma.sql`${id}::uuid`))})`
      : Prisma.empty;
    const [row] = await this.prisma.$queryRaw<Claimed[]>`
      UPDATE reader_subscriptions SET next_check_at = ${leaseUntil}
      WHERE id = (
        SELECT id FROM reader_subscriptions
        WHERE next_check_at IS NOT NULL AND next_check_at <= ${now} ${scope} ${skip}
        ORDER BY next_check_at ASC, id ASC LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      RETURNING id, stripe_account_id AS "stripeAccountId", stripe_subscription_id AS "stripeSubscriptionId"`;
    return row;
  }

  private async scheduleNext(id: string, leaseUntil: Date, intervalMs: number) {
    const sub = await this.prisma.readerSubscription.findUnique({
      where: { id },
      select: { status: true, endedAt: true },
    });
    if (sub) await this.setNextCheckAt(id, leaseUntil, nextCheckAtFor(sub, new Date(), intervalMs));
  }

  private setNextCheckAt(id: string, leaseUntil: Date, nextCheckAt: Date | null) {
    return this.prisma.readerSubscription.updateMany({
      where: { id, nextCheckAt: leaseUntil },
      data: { nextCheckAt },
    });
  }
}
