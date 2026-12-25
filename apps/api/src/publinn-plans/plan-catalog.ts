import { z } from 'zod';

/** What a plan can switch on or off. Each needs a switch per plan and a text in plans.ts. */
export const PLAN_FEATURES = [
  'ownWebsiteDomain',
  'ownSendingDomain',
  'paidPlansForReaders',
  'designByOurTeam', // shown only: our team does it by hand
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

const text = z.string().trim().min(1, 'Write a text here');
const planSchema = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/, 'Use small letters, numbers and dashes'),
  name: text,
  description: text,
  monthlyPrice: z.union(
    [z.number().min(0).multipleOf(0.01), z.literal('contact')],
    "Use a number such as 19 or 19.5, or 'contact'",
  ),
  subscribers: z.union(
    [z.number().int().positive().max(2_147_483_647), z.literal('custom')],
    "Use a whole number above 0 without quotes, or 'custom'",
  ),
  features: z.record(
    z.enum(PLAN_FEATURES),
    z.boolean('Use true or false, without quotes'),
  ),
});
type Plan = z.infer<typeof planSchema>;

const catalogSchema = z
  .strictObject({
    currency: z.string().refine((code) => {
      try {
        new Intl.NumberFormat('en-US', { style: 'currency', currency: code });
        return /^[A-Z]{3}$/.test(code);
      } catch {
        return false;
      }
    }, 'Use a currency code such as USD'),
    startPlan: z.string(),
    warnAtPercent: z.number().min(1).max(100),
    plans: z.array(planSchema).min(1),
    words: z.strictObject({
      everyPlan: z.array(text),
      features: z.record(z.enum(PLAN_FEATURES), text),
      subscribers: text.includes('{count}', 'Keep {count} in this text'),
      customSubscribers: text,
      contactPrice: text,
    }),
  })
  .superRefine(({ plans, startPlan }, ctx) => {
    const ids = plans.map(({ id }) => id);
    for (const [index, id] of ids.entries())
      if (ids.indexOf(id) !== index)
        ctx.addIssue({
          code: 'custom',
          path: ['plans', index, 'id'],
          message: `Another plan already has the id '${id}'`,
        });
    const start = plans.find(({ id }) => id === startPlan);
    if (!start)
      ctx.addIssue({
        code: 'custom',
        path: ['startPlan'],
        message: `There is no plan with the id '${startPlan}'`,
      });
    else if (start.subscribers === 'custom')
      ctx.addIssue({
        code: 'custom',
        path: ['startPlan'],
        message: "The start plan needs a number of subscribers, not 'custom'",
      });
  });

/** What is saved for an account. */
export interface StoredPlan {
  planId: string;
  subscriberLimit: number | null;
}

/** What an account may do. */
export interface AccountPlan {
  id: string;
  name: string;
  /** null: no limit. */
  subscriberLimit: number | null;
  /** False when the saved id is not in the file any more. */
  known: boolean;
  allows: (feature: PlanFeature) => boolean;
}

export type SubscriberState = 'ok' | 'near' | 'reached' | 'over';

const count = (value: number) => value.toLocaleString('en-US');

/** The checked plans file, and every question about it. Throws when the file has a mistake. */
export class PlanCatalog {
  private readonly file: z.infer<typeof catalogSchema>;

  constructor(raw: unknown) {
    const result = catalogSchema.safeParse(raw);
    if (!result.success)
      throw new Error(
        'There is a mistake in the Publinn plans file (src/publinn-plans/plans.ts):\n' +
          result.error.issues
            .map(({ path, message }) => `  - ${where(raw, path)}: ${message}`)
            .join('\n'),
      );
    this.file = result.data;
  }

  has(id: string) {
    return this.file.plans.some((plan) => plan.id === id);
  }

  ids() {
    return this.file.plans.map(({ id }) => id);
  }

  /** Whether each account on this plan gets its own subscriber limit. */
  needsOwnLimit(id: string) {
    return this.file.plans.some(
      (plan) => plan.id === id && plan.subscribers === 'custom',
    );
  }

  /**
   * An account without a saved plan is on the start plan. So is one whose saved id is
   * gone from the file: it can't add anything new, but see `subscriberState`.
   */
  accountPlan(stored: StoredPlan | null): AccountPlan {
    const find = (id: string) => this.file.plans.find((p) => p.id === id);
    const saved = stored && find(stored.planId);
    const plan = saved ?? find(this.file.startPlan)!;
    return {
      id: plan.id,
      name: plan.name,
      subscriberLimit:
        plan.subscribers === 'custom'
          ? (stored?.subscriberLimit ?? null)
          : plan.subscribers,
      known: !stored || !!saved,
      allows: (feature) => plan.features[feature],
    };
  }

  /** 'over' stops emails to readers. Our own mistake (an unknown plan) must never do that. */
  subscriberState(plan: AccountPlan, used: number): SubscriberState {
    const limit = plan.subscriberLimit;
    if (limit === null) return 'ok';
    if (used > limit) return plan.known ? 'over' : 'reached';
    if (used === limit) return 'reached';
    return used >= (limit * this.file.warnAtPercent) / 100 ? 'near' : 'ok';
  }

  /** Why the plan refuses a feature, naming the plan that has it. */
  featureMessage(plan: AccountPlan, feature: PlanFeature) {
    const other = this.file.plans.find((p) => p.features[feature]);
    return (
      `“${this.file.words.features[feature]}” is not part of the ${plan.name} plan.` +
      (other ? ` It comes with the ${other.name} plan.` : '')
    );
  }

  /** How many subscribers the plan holds, and which plan holds more. */
  limitMessage(plan: AccountPlan) {
    const limit = plan.subscriberLimit;
    if (limit === null) return '';
    const more = this.file.plans.find(
      ({ id, subscribers }) =>
        id !== plan.id && (subscribers === 'custom' || subscribers > limit),
    );
    const next = !more
      ? ''
      : more.subscribers === 'custom'
        ? ` The ${more.name} plan can hold more.`
        : ` The ${more.name} plan holds up to ${count(more.subscribers)}.`;
    return `The ${plan.name} plan holds up to ${count(limit)} subscribers.${next}`;
  }

  pausedMessage(plan: AccountPlan) {
    return `Emails to readers are paused, because there are too many subscribers. ${this.limitMessage(plan)} Upgrade or remove some subscribers to send again.`;
  }

  /** What people read about their limit, or null when there is nothing to say. */
  stateMessage(plan: AccountPlan, state: SubscriberState, used: number | null) {
    if (state === 'ok') return null;
    if (state === 'over') return this.pausedMessage(plan);
    if (state === 'near')
      return `${used === null ? 'Your subscriber limit is almost full.' : `You have ${count(used)} subscribers.`} ${this.limitMessage(plan)}`;
    return `Your subscriber limit is full. ${this.limitMessage(plan)} People who sign up are still saved, but one more subscriber pauses emails to readers.`;
  }

  /** The plans side by side, ready to show. */
  cards() {
    const { words, plans, currency } = this.file;
    return {
      everyPlan: words.everyPlan,
      plans: plans.map((plan) => ({
        id: plan.id,
        name: plan.name,
        description: plan.description,
        price:
          plan.monthlyPrice === 'contact'
            ? words.contactPrice
            : price(plan.monthlyPrice, currency),
        /** False: the price is not a number, people ask for it. */
        monthly: plan.monthlyPrice !== 'contact',
        subscribers: this.subscribersText(plan),
        features: PLAN_FEATURES.map((feature) => ({
          text: words.features[feature],
          included: plan.features[feature],
        })),
      })),
    };
  }

  private subscribersText({ subscribers }: Plan) {
    const { words } = this.file;
    return subscribers === 'custom'
      ? words.customSubscribers
      : words.subscribers.replace('{count}', count(subscribers));
  }
}

const price = (value: number, currency: string) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    ...(Number.isInteger(value) && { minimumFractionDigits: 0 }),
  }).format(value);

/** "plans → Lite → monthlyPrice", so nobody has to count the plans. */
function where(raw: unknown, path: PropertyKey[]) {
  if (!path.length) return 'the file';
  const plans = (raw as { plans?: { name?: unknown }[] }).plans;
  return path
    .map((part, index) => {
      const name =
        path[0] === 'plans' && index === 1 && plans?.[Number(part)]?.name;
      return typeof name === 'string' && name ? name : String(part);
    })
    .join(' → ');
}
