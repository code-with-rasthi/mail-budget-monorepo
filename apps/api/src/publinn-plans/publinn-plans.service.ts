import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ownerOf } from '../payments/stripe-accounts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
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
      const unknown = await this.prisma.publinnAccountPlan.groupBy({
        by: ['planId'],
        where: { planId: { notIn: this.catalog.ids() } },
        _count: true,
      });
      for (const { planId, _count } of unknown)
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
    return {
      plan: { id: plan.id, name: plan.name },
      isOwner,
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
        ...this.catalog.cards(),
        contactEmail: this.settings.contactEmail,
      }),
    };
  }

  /** For the lead's command: gives an account a plan. Checks everything before saving. */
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
      await this.prisma.publinnAccountPlan.upsert({
        where: { userId: user.id },
        create: { userId: user.id, planId, subscriberLimit },
        update: { planId, subscriberLimit },
      });
    return {
      before,
      after: this.catalog.accountPlan({ planId, subscriberLimit }),
      ...usage,
    };
  }

  private async planOf(userId: string, db: Tx = this.prisma) {
    return this.catalog.accountPlan(
      await db.publinnAccountPlan.findUnique({
        where: { userId },
        select: { planId: true, subscriberLimit: true },
      }),
    );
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

/** The one error for everything a plan refuses. Its message names the plan to choose. */
const upgradeNeeded = (message: string) =>
  apiError(403, 'publinn_plan_limit', message);
