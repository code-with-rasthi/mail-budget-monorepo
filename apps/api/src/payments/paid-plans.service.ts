import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { lockedActor } from '../members/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import { planProblems, type PlanInput } from './payments.schemas.js';
import { ownerOf, StripeAccountsService } from './stripe-accounts.service.js';

const MAX_PLANS = 20;

const SELECT = {
  id: true,
  name: true,
  monthlyCents: true,
  yearlyCents: true,
  currency: true,
  benefits: true,
  trialDays: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PaidPlanSelect;

type Tx = Prisma.TransactionClient;
type PlanRow = Prisma.PaidPlanGetPayload<{ select: typeof SELECT }>;

const notFound = () => apiError(404, 'plan_not_found', 'Plan not found');
const notReady = () =>
  apiError(
    409,
    'stripe_not_ready',
    'Stripe isn’t ready to take payments yet. Finish setting up Stripe first.',
  );

function requireComplete(plan: PlanRow) {
  const problems = planProblems(plan);
  if (problems.length)
    throw apiError(400, 'plan_incomplete', problems[0].message, problems);
}

@Injectable()
export class PaidPlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: StripeAccountsService,
    private readonly publinnPlans: PublinnPlansService,
  ) {}

  async list(publicationId: string) {
    return {
      items: await this.prisma.paidPlan.findMany({
        where: { publicationId },
        select: SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    };
  }

  create(m: Membership, input: PlanInput) {
    return this.locked(m, async (tx) => {
      await this.requireSelling(m, tx);
      const count = await tx.paidPlan.count({
        where: { publicationId: m.publicationId },
      });
      if (count >= MAX_PLANS)
        throw apiError(409, 'too_many_plans', `You can have up to ${MAX_PLANS} plans.`);
      return tx.paidPlan.create({
        data: { ...input, publicationId: m.publicationId },
        select: SELECT,
      });
    });
  }

  /** A live plan can be edited, but not into something nobody could buy. */
  update(m: Membership, planId: string, input: PlanInput) {
    return this.locked(m, async (tx) => {
      await this.find(tx, m.publicationId, planId);
      const plan = await tx.paidPlan.update({
        where: { id: planId, publicationId: m.publicationId },
        data: input,
        select: SELECT,
      });
      if (plan.status === 'LIVE') requireComplete(plan);
      return plan;
    });
  }

  async setLive(m: Membership, planId: string) {
    await this.requireSelling(m);
    requireComplete(await this.find(this.prisma, m.publicationId, planId));
    // Ask Stripe before locking: its answer can take seconds.
    if (!(await this.accounts.isReady(m.publicationId))) throw notReady();
    return this.locked(m, async (tx) => {
      await this.requireSelling(m, tx);
      requireComplete(await this.find(tx, m.publicationId, planId));
      // The publication may have a new owner since, or Stripe may have changed its mind.
      const account = await tx.stripeAccount.findUnique({
        where: { userId: await ownerOf(tx, m.publicationId) },
        select: { status: true },
      });
      if (account?.status !== 'READY') throw notReady();
      return this.setStatus(tx, m.publicationId, planId, 'LIVE');
    });
  }

  /** The owner's own Publinn plan. Plans that are already live stay live without it. */
  private requireSelling(m: Membership, db?: Tx) {
    return this.publinnPlans.requireFeature(m.publicationId, 'paidPlansForReaders', db);
  }

  setDraft(m: Membership, planId: string) {
    return this.locked(m, async (tx) => {
      await this.find(tx, m.publicationId, planId);
      return this.setStatus(tx, m.publicationId, planId, 'DRAFT');
    });
  }

  async remove(m: Membership, planId: string) {
    await this.locked(m, async (tx) => {
      const plan = await this.find(tx, m.publicationId, planId);
      if (plan.status === 'LIVE')
        throw apiError(409, 'plan_is_live', 'Turn this plan back into a draft before you delete it.');
      await tx.paidPlan.delete({
        where: { id: planId, publicationId: m.publicationId },
      });
    });
  }

  private setStatus(tx: Tx, publicationId: string, id: string, status: PlanRow['status']) {
    return tx.paidPlan.update({
      where: { id, publicationId },
      data: { status },
      select: SELECT,
    });
  }

  private async find(db: Pick<Tx, 'paidPlan'>, publicationId: string, id: string) {
    const plan = await db.paidPlan.findFirst({
      where: { id, publicationId },
      select: SELECT,
    });
    if (!plan) throw notFound();
    return plan;
  }

  /** One change at a time per publication, by someone who still may make it. */
  private locked<T>(m: Membership, change: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      const { role } = await lockedActor(tx, m);
      if (!hasPermission(role, 'plans.manage'))
        throw apiError(403, 'forbidden', 'Your role in this publication does not allow this');
      return change(tx);
    });
  }
}
