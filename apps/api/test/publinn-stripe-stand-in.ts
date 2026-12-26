import type { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { apiError } from '../src/common/errors.js';
import type { Env } from '../src/config/env.js';
import type { PlanForSale } from '../src/publinn-plans/plan-catalog.js';
import { PublinnStripe, type PlanPage } from '../src/publinn-billing/publinn-stripe.js';
import {
  CHECKOUT_ID,
  productId,
  publinnSubscriptionState,
  type PublinnSubscriptionState,
  type SubscriptionFacts,
} from '../src/publinn-billing/publinn-subscription-state.js';

export const PUBLINN_SECRET = 'whsec_publinn_only_for_tests';
export const sign = (payload: string, secret: string): string =>
  new Stripe('sk_test_only_for_tests').webhooks.generateTestHeaderString({ payload, secret });
const MONTH = 30 * 86_400;
const seconds = () => Math.floor(Date.now() / 1000);

interface Price {
  id: string;
  unit_amount: number;
  product: string;
}
interface Invoice {
  id: string;
  status: 'open' | 'paid' | 'void';
  amount: number;
  created: number;
  hosted_invoice_url: string;
  next_payment_attempt: number | null;
}
interface Subscription {
  id: string;
  customer: string;
  checkoutId?: string;
  currency: string;
  status: Stripe.Subscription.Status;
  price: Price;
  periodEnd: number;
  cancelAtPeriodEnd: boolean;
  endedAt: number | null;
  later: Price | null;
  pending: Price | null;
  card: string;
  invoices: Invoice[];
}

/** Publinn's own Stripe account, in memory. Signatures and reading its answers are the real code. */
export class PublinnStripeStandIn extends PublinnStripe {
  pages = new Map<string, PlanPage & { status: 'open' | 'complete' | 'expired'; subscriptionId: string | null }>();
  subscriptions = new Map<string, Subscription>();
  /** The card each customer chose in the portal. */
  chosenCards = new Map<string, string>();
  emails = new Map<string, string>();
  portals: string[] = [];
  /** What the next payment does. */
  card: 'pays' | 'declined' | 'asks the bank' = 'pays';
  down = false;
  /** Runs while Stripe is "answering", to test answers that arrive late. */
  whileReading: (() => Promise<void>) | null = null;
  private upgrades = new Set<string>();
  private count = 0;

  constructor(private readonly pageUrl = (id: string) => `https://checkout.stripe.test/${id}`) {
    super({
      get: (name: string) => (name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : PUBLINN_SECRET),
    } as unknown as ConfigService<Env, true>);
  }

  private async answer() {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (this.down) throw apiError(502, 'stripe_unavailable', 'Down');
  }
  private price(plan: PlanForSale): Price {
    const product = productId(plan.id);
    return { id: `price_${product}_${plan.priceCents}`, unit_amount: plan.priceCents, product };
  }
  private invoice(sub: Subscription, amount: number, status: Invoice['status']) {
    const id = `in_${this.count++}`;
    sub.invoices.push({
      id, status, amount, created: seconds(), next_payment_attempt: null,
      hosted_invoice_url: this.pageUrl(id),
    });
  }
  get(id: string) {
    return this.subscriptions.get(id)!;
  }
  paid(id: string) {
    return this.get(id).invoices.filter(({ status }) => status === 'paid').map(({ amount }) => amount);
  }

  override async createCustomer(userId: string, email: string) {
    await this.answer();
    this.emails.set(`cus_${userId}`, email);
    return `cus_${userId}`;
  }
  override async openPage(page: PlanPage) {
    await this.answer();
    const id = `cs_${page.checkoutId}`;
    if (!this.pages.has(id)) this.pages.set(id, { ...page, status: 'open', subscriptionId: null });
    return { id, url: this.pageUrl(id) };
  }
  override async readPage(id: string) {
    await this.answer();
    const { status, subscriptionId } = this.pages.get(id)!;
    return { status, subscriptionId, url: this.pageUrl(id) };
  }
  override async closePage(id: string) {
    await this.answer();
    const page = this.pages.get(id)!;
    if (page.status === 'open') page.status = 'expired';
  }
  override async read(id: string): Promise<PublinnSubscriptionState | null> {
    await this.answer();
    const sub = this.subscriptions.get(id);
    const answer = sub && publinnSubscriptionState(this.facts(sub));
    const during = this.whileReading;
    this.whileReading = null;
    await during?.();
    return answer ?? null;
  }
  override async previewUpgrade(state: PublinnSubscriptionState, plan: PlanForSale, at: number) {
    await this.answer();
    const sub = this.get(state.id);
    const rest = Math.max(0, sub.periodEnd - at) / MONTH;
    return Math.round((plan.priceCents - sub.price.unit_amount) * Math.min(1, rest));
  }
  override async upgrade(state: PublinnSubscriptionState, plan: PlanForSale, at: number, key: string) {
    const amount = await this.previewUpgrade(state, plan, at);
    if (this.upgrades.has(key)) return;
    this.upgrades.add(key);
    const sub = this.get(state.id);
    if (this.card === 'pays') {
      sub.price = this.price(plan);
      this.invoice(sub, amount, 'paid');
    } else {
      sub.pending = this.price(plan);
      this.invoice(sub, amount, 'open');
    }
  }
  override async needsConfirmation() {
    await this.answer();
    return this.card === 'asks the bank';
  }
  override async voidOpenInvoices(id: string) {
    await this.answer();
    const sub = this.get(id);
    for (const invoice of sub.invoices) if (invoice.status === 'open') invoice.status = 'void';
    sub.pending = null;
  }
  override async changeLater(state: PublinnSubscriptionState, plan: PlanForSale) {
    await this.answer();
    this.get(state.id).later = this.price(plan);
  }
  override async release(scheduleId: string) {
    await this.answer();
    this.get(scheduleId.replace('sched_', '')).later = null;
  }
  override async cancelLater(id: string) {
    await this.answer();
    this.get(id).cancelAtPeriodEnd = true;
  }
  override async undoCancel(id: string) {
    await this.answer();
    this.get(id).cancelAtPeriodEnd = false;
  }
  override async end(id: string) {
    await this.answer();
    const sub = this.get(id);
    if (sub.status === 'canceled') return;
    sub.status = 'canceled';
    sub.endedAt = seconds();
  }
  override async useCard(id: string, card: string) {
    await this.answer();
    this.get(id).card = card;
  }
  override async portal(customer: string, returnUrl: string) {
    await this.answer();
    this.portals.push(customer);
    return returnUrl + '#portal';
  }

  /** The owner pays on this page. We were not told yet. */
  pay(url: string) {
    const page = this.pages.get(url.split('/').at(-1)!)!;
    if (page.status !== 'open') throw new Error('This page is closed');
    page.status = 'complete';
    page.subscriptionId = `sub_${page.checkoutId}`;
    const sub: Subscription = {
      id: page.subscriptionId, customer: page.customerId, checkoutId: page.checkoutId,
      currency: page.plan.currency.toLowerCase(), status: 'active', price: this.price(page.plan),
      periodEnd: seconds() + MONTH, cancelAtPeriodEnd: false, endedAt: null, later: null, pending: null,
      card: 'pm_first', invoices: [],
    };
    this.subscriptions.set(sub.id, sub);
    this.invoice(sub, page.plan.priceCents, 'paid');
    return sub.id;
  }
  /** The owner finishes the payment that waits for their bank. */
  finishPayment(id: string) {
    const sub = this.get(id);
    sub.invoices.find(({ status }) => status === 'open')!.status = 'paid';
    if (sub.pending) sub.price = sub.pending;
    sub.pending = null;
    sub.status = 'active';
  }
  /** The paid month ends: what was planned happens, and the next month is charged. */
  nextMonth(id: string, { retryInDays = 3 }: { retryInDays?: number | null } = {}) {
    const sub = this.get(id);
    if (sub.cancelAtPeriodEnd) {
      sub.status = 'canceled';
      sub.endedAt = seconds();
      return;
    }
    if (sub.later) sub.price = sub.later;
    sub.later = null;
    sub.periodEnd += MONTH;
    this.invoice(sub, sub.price.unit_amount, this.card === 'pays' ? 'paid' : 'open');
    if (this.card === 'pays') return;
    sub.status = 'past_due';
    if (retryInDays !== null) sub.invoices.at(-1)!.next_payment_attempt = seconds() + retryInDays * 86_400;
  }

  private facts(sub: Subscription): SubscriptionFacts {
    const running = sub.status !== 'canceled';
    return {
      id: sub.id,
      metadata: (sub.checkoutId ? { [CHECKOUT_ID]: sub.checkoutId } : {}) as Stripe.Metadata,
      currency: sub.currency,
      status: sub.status,
      cancel_at: sub.cancelAtPeriodEnd && running ? sub.periodEnd : null,
      cancel_at_period_end: sub.cancelAtPeriodEnd,
      ended_at: sub.endedAt,
      default_payment_method: sub.card,
      customer: {
        id: sub.customer,
        invoice_settings: { default_payment_method: this.chosenCards.get(sub.customer) ?? null },
      },
      latest_invoice: { ...sub.invoices.at(-1) },
      pending_update: sub.pending && { subscription_items: [{ price: sub.pending }] },
      schedule: sub.later && {
        id: `sched_${sub.id}`,
        status: 'active',
        current_phase: { start_date: sub.periodEnd - MONTH, end_date: sub.periodEnd },
        phases: [
          { start_date: sub.periodEnd - MONTH, items: [{ price: sub.price }] },
          { start_date: sub.periodEnd, items: [{ price: sub.later }] },
        ],
      },
      items: { data: [{ id: `si_${sub.id}`, current_period_end: sub.periodEnd, price: sub.price }] },
    };
  }
}
