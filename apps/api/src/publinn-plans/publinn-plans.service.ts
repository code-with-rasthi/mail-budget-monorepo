import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ownerOf } from '../payments/stripe-accounts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { accountBilling, planAction, GIVES_PLAN } from './account-billing.js';
import {
  PLAN_FEATURES,
  type PlanCatalog,
  type PlanFeature,
} from './plan-catalog.js';

export const PUBLINN_PLANS = Symbol('PUBLINN_PLANS');
export interface PublinnPlansSettings {
  /** Off: no limits, and the plan screen is hidden. */
  enabled: boolean;
  contactEmail: string | null;
  /** Stripe is set up for these plans. Without it, nobody can buy or change one. */
  paymentsReady?: boolean;
  catalog: PlanCatalog;
}

/** Room for new subscribers. Whoever adds some lowers `left`. */
export interface SubscriberRoom {
  left: number;
  message: string;
}

type Tx = Prisma.TransactionClient;

/**
 * Publinn's own plans: what a publication's owner may do. Not the plans owners sell to
 * their readers (PaidPlansService).
 *
 * A plan belongs to the owner's account and covers every publication they own; the team
 * follows it. Only new things are refused: what exists is never removed or switched off.
 * Counted are ACTIVE subscribers, together over all publications that aren't deleted.
 */
@Injectable()
export class PublinnPlansService implements OnModuleInit {
  private readonly logger = new Logger(PublinnPlansService.name);
  private readonly catalog: PlanCatalog;
  readonly enabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PUBLINN_PLANS) private readonly settings: PublinnPlansSettings,
  ) {
    this.catalog = settings.catalog;
    this.enabled = settings.enabled;
  }

  /** Says so loudly when an id was removed from the plans file but accounts still have it. */
  async onModuleInit() {
    if (!this.enabled) return;
    try {
      const gone = { planId: { notIn: this.catalog.ids() } };
      const given = await this.prisma.publinnAccountPlan.groupBy({
        by: ['planId'],
        where: gone,
        _count: true,
      });
      const paid = await this.prisma.publinnSubscription.groupBy({
        by: ['planId'],
        where: { ...gone, status: { in: GIVES_PLAN } },
        _count: true,
      });
      for (const { planId, _count } of [...given, ...paid])
        this.logger.error(
          `${_count} accounts have the Publinn plan '${planId}', which is not in plans.ts. Put it back: until then they can't add anything new.`,
        );
    } catch (err) {
      this.logger.error(`Couldn't check the saved plans: ${String(err)}`);
    }
  }

  /** Throws unless the plan of the publication's owner has this feature. */
  async requireFeature(
    publicationId: string,
    feature: PlanFeature,
    db: Tx = this.prisma,
  ) {
    if (!this.enabled) return;
    const plan = await this.planOf(await ownerOf(db, publicationId), db);
    if (!plan.allows(feature))
      throw upgradeNeeded(this.catalog.featureMessage(plan, feature));
  }

  /**
   * How many subscribers can still be added by hand or by import, or null without a
   * limit. With `lock`, other imports of the same account wait until `tx` ends, so two at
   * once can't both use the last places. Take it after the publication's own lock.
   */
  async subscriberRoom(
    tx: Tx,
    publicationId: string,
    { lock }: { lock: boolean },
  ): Promise<SubscriberRoom | null> {
    if (!this.enabled) return null;
    const ownerId = await ownerOf(tx, publicationId);
    if (lock)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`publinn-plan:${ownerId}`}, 0))`;
    const plan = await this.planOf(ownerId, tx);
    if (plan.subscriberLimit === null) return null;
    const { used } = await this.usage(ownerId, tx);
    return {
      left: Math.max(0, plan.subscriberLimit - used),
      message: this.catalog.limitMessage(plan),
    };
  }

  /** Why emails to readers are stopped, or null when they may go out. */
  async emailsPaused(
    publicationId: string,
    db: Tx = this.prisma,
  ): Promise<string | null> {
    if (!this.enabled) return null;
    const ownerId = await ownerOf(db, publicationId);
    const plan = await this.planOf(ownerId, db);
    if (plan.subscriberLimit === null) return null;
    const { used } = await this.usage(ownerId, db);
    return this.catalog.subscriberState(plan, used) === 'over'
      ? this.catalog.pausedMessage(plan)
      : null;
  }

  async requireEmails(publicationId: string, db: Tx = this.prisma) {
    const paused = await this.emailsPaused(publicationId, db);
    if (paused) throw upgradeNeeded(paused);
  }

  /**
   * What the dashboard shows. How many subscribers the account has over all its
   * publications, and the plans to choose from, are only for the owner: a team member may
   * not know the owner's other publications.
   */
  async view({ publicationId, userId, role }: Membership) {
    if (!this.enabled)
      throw apiError(404, 'not_found', 'Plans are not available yet');
    const ownerId = await ownerOf(this.prisma, publicationId);
    const plan = await this.planOf(ownerId);
    const { used, publications } = await this.usage(ownerId);
    const isOwner =
      hasPermission(role, 'publinnPlan.manage') && ownerId === userId;
    let state = this.catalog.subscriberState(plan, used);
    if (state === 'near' && !isOwner) state = 'ok';
    // Always about the person who asks. Someone who gave their publication away may still pay.
    const account = await this.account(userId);
    const billing = accountBilling(this.catalog, account);
    const cards = this.catalog.cards();
    return {
      plan: { id: plan.id, name: plan.name },
      isOwner,
      ...((isOwner || account.subscription) && { billing }),
      /** Why a feature is refused. Features the plan has are left out. */
      refused: Object.fromEntries(
        PLAN_FEATURES.filter((feature) => !plan.allows(feature)).map(
          (feature) => [feature, this.catalog.featureMessage(plan, feature)],
        ),
      ),
      subscribers: {
        state,
        limit: plan.subscriberLimit,
        message: this.catalog.stateMessage(plan, state, isOwner ? used : null),
        ...(isOwner && { used, publications }),
      },
      ...(isOwner && {
        everyPlan: cards.everyPlan,
        plans: cards.plans.map((card) => ({
          ...card,
          action: planAction(this.catalog, account, card.id),
        })),
        contactEmail: this.settings.contactEmail,
      }),
    };
  }

  /** What an account was given and what it pays for. */
  async account(userId: string, db: Tx = this.prisma) {
    const [given, subscription] = await Promise.all([
      this.givenPlan(userId, db),
      this.paidPlan(userId, db),
    ]);
    return {
      ready: this.enabled && !!this.settings.paymentsReady,
      given,
      subscription,
    };
  }

  /** What moving to this plan means for an account. A given plan stays what counts. */
  async compare(userId: string, planId: string) {
    const from = await this.planOf(userId);
    const to = (await this.givenPlan(userId, this.prisma))
      ? from
      : this.catalog.accountPlan({ planId, subscriberLimit: null });
    const { used } = await this.usage(userId);
    return { to, notes: this.catalog.changeNotes(from, to, used) };
  }

  async ownsPublication(userId: string) {
    return (await this.usage(userId)).publications > 0;
  }

  /**
   * For the lead's command: gives an account a plan. Checks everything before saving.
   * PublinnBillingService.give wraps it and looks after what the account pays.
   */
  async assign(
    input: { email: string; planId?: string; subscriberLimit?: number },
    apply: boolean,
  ) {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!user) throw new Error(`No account has the email ${email}.`);
    const before = await this.planOf(user.id);
    const usage = await this.usage(user.id);
    if (input.planId === undefined) return { before, after: null, ...usage };

    const { planId, subscriberLimit = null } = input;
    if (!this.catalog.has(planId))
      throw new Error(
        `There is no plan '${planId}'. Use one of: ${this.catalog.ids().join(', ')}.`,
      );
    const own = this.catalog.needsOwnLimit(planId);
    if (own && subscriberLimit === null)
      throw new Error(`The plan '${planId}' needs --subscribers <number>.`);
    if (!own && subscriberLimit !== null)
      throw new Error(
        `The plan '${planId}' has a fixed limit. Leave --subscribers out.`,
      );
    if (apply)
      await this.prisma.$transaction(async (tx) => {
        await lockBilling(tx, user.id);
        const paying = await tx.publinnCheckout.findFirst({
          where: { userId: user.id, closedAt: null },
        });
        if (paying && !this.catalog.isStart(planId))
          throw new Error(
            'The owner is on the payment page right now. Try again in a minute.',
          );
        await tx.publinnAccountPlan.upsert({
          where: { userId: user.id },
          create: { userId: user.id, planId, subscriberLimit },
          update: { planId, subscriberLimit },
        });
      });
    // Back on the start plan means: nothing given any more, so a paid plan counts again.
    const stored = this.catalog.isStart(planId)
      ? await this.paidPlan(user.id)
      : { planId };
    const after = this.catalog.accountPlan(
      stored && { planId: stored.planId, subscriberLimit },
    );
    return { before, after, ...usage };
  }

  /** A plan the lead gave comes first, then the one they pay for. */
  private async planOf(userId: string, db: Tx = this.prisma) {
    const stored =
      (await this.givenPlan(userId, db)) ?? (await this.paidPlan(userId, db));
    return this.catalog.accountPlan(
      stored && {
        planId: stored.planId,
        subscriberLimit:
          'subscriberLimit' in stored ? stored.subscriberLimit : null,
      },
    );
  }

  /** Saved as the start plan is the same as not given: they may buy one. */
  private async givenPlan(userId: string, db: Tx) {
    const given = await db.publinnAccountPlan.findUnique({
      where: { userId },
      select: { planId: true, subscriberLimit: true },
    });
    return given && !this.catalog.isStart(given.planId) ? given : null;
  }

  private paidPlan(userId: string, db: Tx = this.prisma) {
    return db.publinnSubscription.findFirst({
      where: { userId, status: { in: GIVES_PLAN } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /** Where an old publication has several owners, the first one counts, as in `ownerOf`. */
  private async usage(userId: string, db: Tx = this.prisma) {
    const [row] = await db.$queryRaw<{ used: number; publications: number }[]>`
      WITH owned AS MATERIALIZED (
        SELECT p.id
        FROM publication_members m
        JOIN publications p ON p.id = m.publication_id AND p.deleted_at IS NULL
        WHERE m.user_id = ${userId}::uuid AND m.role = 'OWNER' AND m.status = 'ACTIVE'
          AND m.user_id = (
            SELECT o.user_id FROM publication_members o
            WHERE o.publication_id = p.id AND o.role = 'OWNER' AND o.status = 'ACTIVE'
            ORDER BY o.created_at, o.user_id
            LIMIT 1
          )
      )
      SELECT
        (SELECT count(*)::int FROM owned) AS publications,
        (SELECT count(*)::int FROM subscribers s
          WHERE s.publication_id IN (SELECT id FROM owned)
            AND s.status = 'ACTIVE') AS used`;
    return row;
  }
}

/** Buying and being given a plan wait for each other, until `tx` ends. */
export const lockBilling = (tx: Tx, userId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`publinn-billing:${userId}`}, 0))`;

/** The one error for everything a plan refuses. Its message names the plan to choose. */
const upgradeNeeded = (message: string) =>
  apiError(403, 'publinn_plan_limit', message);
