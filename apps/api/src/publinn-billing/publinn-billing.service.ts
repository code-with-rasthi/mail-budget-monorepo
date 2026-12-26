import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { PublinnCheckout } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  GIVES_PLAN,
  planAction,
  type PlanAction,
} from '../publinn-plans/account-billing.js';
import { money, type PlanForSale } from '../publinn-plans/plan-catalog.js';
import {
  lockBilling,
  PUBLINN_PLANS,
  PublinnPlansService,
  type PublinnPlansSettings,
} from '../publinn-plans/publinn-plans.service.js';
import { PublinnStripe } from './publinn-stripe.js';
import type { PublinnSubscriptionState } from './publinn-subscription-state.js';
import {
  PAGE_OPEN_MS,
  PublinnSubscriptionsService,
} from './publinn-subscriptions.service.js';

const SETTINGS = '/dashboard/settings?tab=billing';
/** After this, a request that never heard back from Stripe is over. */
const ANSWER_MS = 2 * 60_000;
/** How long the amount in the confirmation stays valid. */
const QUOTE_SECONDS = 15 * 60;

const conflict = (code: string, message: string) =>
  apiError(409, code, message);
const busy = () =>
  conflict(
    'billing_busy',
    'We’re still working on your last click. Try again in a moment.',
  );
const planUnavailable = () =>
  conflict(
    'plan_unavailable',
    'You can’t switch to this plan right now. Reload the page to see your choices.',
  );
const alreadyPaying = () =>
  conflict('already_paying', 'You already have a paid plan.');

/** What an owner is about to agree to. */
interface Offer {
  action: Exclude<PlanAction, 'buy'>;
  plan: PlanForSale | null; // null: back to the start plan
  state: PublinnSubscriptionState;
  prorationDate: number;
  amountDue: number;
  /** Null: at once. */
  startsAt: Date | null;
}

/**
 * Buying, changing and stopping a Publinn plan. Every method is about the signed-in person's
 * own account, never about a publication's owner. Prices come from the plans file only.
 */
@Injectable()
export class PublinnBillingService {
  private readonly settingsUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: PublinnStripe,
    private readonly plans: PublinnPlansService,
    private readonly subscriptions: PublinnSubscriptionsService,
    @Inject(PUBLINN_PLANS) private readonly settings: PublinnPlansSettings,
    config: ConfigService<Env, true>,
  ) {
    this.settingsUrl =
      new URL(config.get('WEB_ORIGIN', { infer: true })).origin + SETTINGS;
  }

  /** Stripe's payment page for this plan. Trying again returns the same page. */
  async checkout(userId: string, planId: string) {
    this.requireReady();
    if (!(await this.plans.ownsPublication(userId)))
      throw apiError(
        403,
        'forbidden',
        'Only the owner of a publication can buy a plan.',
      );
    const plan = this.settings.catalog.forSale(planId);
    if (!plan) throw planUnavailable();
    // A second turn is needed after closing a page the owner left behind.
    for (let turn = 0; turn < 3; turn++) {
      const checkout = await this.claim(userId, plan);
      const same =
        checkout.planId === plan.id &&
        checkout.priceCents === plan.priceCents &&
        checkout.currency === plan.currency;
      if (!checkout.stripeSessionId) {
        if (!same) throw busy();
        return { url: await this.open(checkout, userId, plan) };
      }
      const url = await this.reuse(checkout, checkout.stripeSessionId, same);
      if (url) return { url };
    }
    throw busy();
  }

  /** The account's open checkout, or a new one. One at a time, so there is one page to pay on. */
  private claim(userId: string, plan: PlanForSale) {
    return this.prisma.$transaction(async (tx) => {
      await lockBilling(tx, userId);
      if (await this.subscriptions.findRunning(userId, tx))
        throw alreadyPaying();
      const account = await this.plans.account(userId, tx);
      if (planAction(this.settings.catalog, account, plan.id) !== 'buy')
        throw planUnavailable();
      const open = await tx.publinnCheckout.findFirst({
        where: { userId, closedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (
        open?.stripeSessionId ||
        (open && Date.now() - open.createdAt.getTime() < ANSWER_MS)
      )
        return open;
      if (open)
        await tx.publinnCheckout.update({
          where: { id: open.id },
          data: { closedAt: new Date() },
        });
      return tx.publinnCheckout.create({
        data: {
          userId,
          planId: plan.id,
          priceCents: plan.priceCents,
          currency: plan.currency,
        },
      });
    });
  }

  private async open(
    checkout: PublinnCheckout,
    userId: string,
    plan: PlanForSale,
  ) {
    let page: { id: string; url: string };
    try {
      page = await this.stripe.openPage({
        checkoutId: checkout.id,
        customerId: await this.customer(userId),
        plan,
        expiresAt: new Date(checkout.createdAt.getTime() + PAGE_OPEN_MS),
        successUrl: this.settingsUrl + '&paid=1',
        cancelUrl: this.settingsUrl,
      });
    } catch (err) {
      await this.prisma.publinnCheckout.updateMany({
        where: { id: checkout.id, stripeSessionId: null },
        data: { closedAt: new Date() },
      });
      throw err;
    }
    const { count } = await this.prisma.publinnCheckout.updateMany({
      where: { id: checkout.id, closedAt: null },
      data: { stripeSessionId: page.id },
    });
    if (count) return page.url;
    // Given up on while Stripe was answering: nobody may pay on this page.
    await this.stripe.closePage(page.id);
    throw busy();
  }

  /** The page's address if it still fits. Otherwise closes it, so another one can open. */
  private async reuse(
    checkout: PublinnCheckout,
    sessionId: string,
    wanted: boolean,
  ) {
    let page = await this.stripe.readPage(sessionId);
    if (page.status === 'open' && wanted) return page.url;
    if (page.status === 'open') {
      await this.stripe.closePage(sessionId);
      // They may have paid in another tab just before.
      page = await this.stripe.readPage(sessionId);
      if (page.status === 'open') throw busy();
    }
    if (page.status === 'complete') {
      if (page.subscriptionId)
        await this.subscriptions.sync(page.subscriptionId);
      throw alreadyPaying();
    }
    await this.subscriptions.closeCheckout(checkout.id);
    return null;
  }

  /**
   * Asks Stripe again, after its payment page or its portal: the owner may be back before
   * Stripe's message. `paid` is true only once the plan counts in our own database.
   */
  async refresh(userId: string) {
    if (this.stripe.available) {
      const open = await this.prisma.publinnCheckout.findFirst({
        where: { userId, closedAt: null, stripeSessionId: { not: null } },
        orderBy: { createdAt: 'desc' },
      });
      const page = open && (await this.stripe.readPage(open.stripeSessionId!));
      const running = await this.subscriptions.findRunning(userId);
      const id = page?.subscriptionId ?? running?.stripeSubscriptionId;
      if (id) await this.subscriptions.sync(id);
    }
    const running = await this.subscriptions.findRunning(userId);
    return { paid: !!running && GIVES_PLAN.includes(running.status) };
  }

  /** What changes, when, and what it costs now. `quote` goes back with the confirmation. */
  async preview(userId: string, planId: string) {
    return this.alone(userId, async () => {
      const now = Math.floor(Date.now() / 1000);
      const offer = await this.offer(userId, planId, now);
      const { plan, state, action, amountDue, startsAt } = offer;
      const { to, notes } = await this.plans.compare(userId, planId);
      return {
        action,
        planName: to.name,
        payNow: action === 'upgrade' ? money(amountDue, plan!.currency) : null,
        price: plan && money(plan.priceCents, plan.currency),
        startsAt,
        renewsAt: state.copy.currentPeriodEnd,
        notes,
        // The random part makes each look its own request to Stripe, so trying again after a
        // declined card never gets the old answer.
        quote: quoteOf(offer, randomBytes(8).toString('hex')),
      };
    });
  }

  /** Does what the preview said. Refuses when anything in it changed since. */
  async change(userId: string, planId: string, quote: string) {
    return this.alone(userId, async () => {
      const [date, nonce] = quote.split('.');
      const prorationDate = Number(date);
      const age = Date.now() / 1000 - prorationDate;
      const changed = () =>
        conflict(
          'quote_changed',
          'Something changed since you opened this. Please look at it again.',
        );
      if (!(age > -5 && age < QUOTE_SECONDS)) throw changed();
      const offer = await this.offer(userId, planId, prorationDate);
      if (quoteOf(offer, nonce) !== quote) throw changed();
      const { action, plan, state } = offer;
      if (action === 'upgrade')
        return this.upgrade(state, plan!, prorationDate, quote);

      // An upgrade that still waits for its payment is over.
      if (state.copy.pendingPlanId)
        await this.stripe.voidOpenInvoices(state.id);
      if (action === 'downgrade') await this.stripe.changeLater(state, plan!);
      // This month was never paid, so there is no paid time left to wait for.
      else if (state.copy.status === 'PAST_DUE')
        await this.stripe.end(state.id);
      else {
        if (state.scheduleId) await this.stripe.release(state.scheduleId);
        await this.stripe.cancelLater(state.id);
      }
      await this.subscriptions.sync(state.id);
      return { payUrl: null };
    });
  }

  private async upgrade(
    state: PublinnSubscriptionState,
    plan: PlanForSale,
    prorationDate: number,
    quote: string,
  ) {
    await this.stripe.upgrade(
      state,
      plan,
      prorationDate,
      `${state.id}:${quote}`,
    );
    const after = await this.subscriptions.sync(state.id);
    if (after?.planId === plan.id) return { payUrl: null };
    const invoice = after?.copy.pendingPlanId ? after.openInvoice : null;
    if (invoice?.url && (await this.stripe.needsConfirmation(invoice.id)))
      return { payUrl: invoice.url };
    // Declined. Nothing stays open, so a later try starts fresh.
    await this.stripe.voidOpenInvoices(state.id);
    await this.subscriptions.sync(state.id);
    throw apiError(
      402,
      'payment_failed',
      'Your card was declined, so nothing changed. Update your card and try again.',
    );
  }

  /** Undoes a cancellation or a smaller plan that hasn't started. */
  async keep(userId: string) {
    return this.alone(userId, async () => {
      const state = await this.current(userId);
      if (state.copy.nextPlanId && state.scheduleId)
        await this.stripe.release(state.scheduleId);
      if (state.copy.cancelsAt) await this.stripe.undoCancel(state.id);
      await this.subscriptions.sync(state.id);
    });
  }

  /** Stripe's page for the payment that is open: a failed one, or an upgrade to confirm. */
  async pay(userId: string) {
    this.requireReady();
    const { openInvoice } = await this.current(userId);
    if (!openInvoice?.url)
      throw conflict('nothing_to_pay', 'There is nothing to pay right now.');
    return { url: openInvoice.url };
  }

  /** The card and the invoices, on Stripe's own page. Also for whoever stopped paying. */
  async portal(userId: string) {
    this.requireReady();
    const customer = await this.prisma.publinnCustomer.findUnique({
      where: { userId },
    });
    if (!customer)
      throw conflict('nothing_to_pay', 'You have no invoices yet.');
    return {
      url: await this.stripe.portal(
        customer.stripeCustomerId,
        this.settingsUrl + '&back=1',
      ),
    };
  }

  /**
   * For the lead's command: gives an account a plan, and looks after what it pays. An
   * account that pays is only changed with `stopPaying`, which ends that in Stripe at once.
   * Giving the start plan takes a given plan back; what they pay for then counts again.
   */
  async give(
    input: { email: string; planId?: string; subscriberLimit?: number },
    { apply, stopPaying }: { apply: boolean; stopPaying: boolean },
  ) {
    const result = await this.plans.assign(input, false);
    const { id: userId } = await this.prisma.user.findUniqueOrThrow({
      where: { email: input.email.trim().toLowerCase() },
      select: { id: true },
    });
    const gift =
      input.planId !== undefined &&
      !this.settings.catalog.isStart(input.planId);
    if (gift && apply) await this.leavePage(userId);
    const running = await this.subscriptions.findRunning(userId);
    const paying = running && {
      planName: this.settings.catalog.nameOf(running.planId),
      price: money(running.priceCents, running.currency),
      stripeSubscriptionId: running.stripeSubscriptionId,
    };
    if (apply && input.planId !== undefined) {
      if (gift && paying && !stopPaying)
        throw new Error(
          `This account pays ${paying.price} a month for ${paying.planName}. Nothing was changed. Add --stop-paying to end that in Stripe now.`,
        );
      if (gift && paying && !this.stripe.available)
        throw new Error(
          'This account pays through Stripe, but STRIPE_SECRET_KEY is not set here. Nothing was changed.',
        );
      await this.plans.assign(input, true);
      if (gift && paying) {
        // The plan is saved first: if Stripe fails now, they lose nothing and it can be repeated.
        await this.stripe.end(paying.stripeSubscriptionId);
        await this.subscriptions.sync(paying.stripeSubscriptionId);
      }
    }
    return { ...result, paying, gift };
  }

  /** Closes a payment page the owner has open, or learns that they just paid on it. */
  private async leavePage(userId: string) {
    const open = await this.prisma.publinnCheckout.findFirst({
      where: { userId, closedAt: null },
    });
    if (!open || !this.stripe.available) return;
    if (open.stripeSessionId) {
      await this.stripe.closePage(open.stripeSessionId);
      const page = await this.stripe.readPage(open.stripeSessionId);
      if (page.status === 'open') throw busy();
      if (page.subscriptionId)
        await this.subscriptions.sync(page.subscriptionId);
    }
    await this.subscriptions.closeCheckout(open.id);
  }

  private async offer(
    userId: string,
    planId: string,
    prorationDate: number,
  ): Promise<Offer> {
    const { catalog } = this.settings;
    const state = await this.current(userId);
    const account = await this.plans.account(userId);
    const action = planAction(catalog, account, planId);
    if (!action || action === 'buy') throw planUnavailable();
    const plan = action === 'cancel' ? null : catalog.forSale(planId);
    let amountDue = 0;
    if (action === 'upgrade') {
      // Left over from a smaller plan that has started since. It would undo this change.
      if (state.scheduleId) await this.stripe.release(state.scheduleId);
      amountDue = await this.stripe.previewUpgrade(state, plan!, prorationDate);
    }
    const atOnce =
      action === 'upgrade' ||
      (action === 'cancel' && state.copy.status === 'PAST_DUE');
    return {
      action,
      plan,
      state,
      prorationDate,
      amountDue,
      startsAt: atOnce ? null : state.copy.currentPeriodEnd,
    };
  }

  /** The running subscription, read from Stripe now, so old data decides nothing. */
  private async current(userId: string) {
    const none = () =>
      conflict('not_paying', 'You don’t have a paid plan right now.');
    const running = await this.subscriptions.findRunning(userId);
    if (!running) throw none();
    const state = await this.subscriptions.sync(running.stripeSubscriptionId);
    if (!state || !GIVES_PLAN.includes(state.copy.status)) throw none();
    return state;
  }

  private async customer(userId: string) {
    const find = () =>
      this.prisma.publinnCustomer.findUnique({ where: { userId } });
    const known = await find();
    if (known) return known.stripeCustomerId;
    const { email } = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const stripeCustomerId = await this.stripe.createCustomer(userId, email);
    await this.prisma.publinnCustomer.createMany({
      data: { userId, stripeCustomerId },
      skipDuplicates: true,
    });
    return (await find())!.stripeCustomerId;
  }

  /** One change at a time per account, without a database transaction open while Stripe answers. */
  private async alone<T>(userId: string, work: () => Promise<T>) {
    this.requireReady();
    const busyUntil = new Date(Date.now() + 3 * 60_000);
    const { count } = await this.prisma.publinnCustomer.updateMany({
      where: {
        userId,
        OR: [{ busyUntil: null }, { busyUntil: { lt: new Date() } }],
      },
      data: { busyUntil },
    });
    if (!count) {
      const paying = await this.subscriptions.findRunning(userId);
      throw paying
        ? busy()
        : conflict('not_paying', 'You don’t have a paid plan right now.');
    }
    try {
      return await work();
    } finally {
      await this.prisma.publinnCustomer.updateMany({
        where: { userId, busyUntil },
        data: { busyUntil: null },
      });
    }
  }

  private requireReady() {
    if (!this.settings.enabled || !this.settings.paymentsReady)
      throw apiError(
        404,
        'not_found',
        'You can’t change your plan here yet. Upgrades open soon.',
      );
  }
}

/** Changes whenever the owner would pay something else, get something else, or at another time. */
function quoteOf(offer: Offer, nonce: string) {
  const { action, plan, state, prorationDate, amountDue, startsAt } = offer;
  const seen = [
    action,
    plan?.id,
    plan?.priceCents,
    plan?.currency,
    state.id,
    state.copy.priceCents,
    amountDue,
    startsAt?.getTime(),
    prorationDate,
    nonce,
  ];
  const hash = createHash('sha256').update(JSON.stringify(seen)).digest('hex');
  return `${prorationDate}.${nonce}.${hash.slice(0, 32)}`;
}
