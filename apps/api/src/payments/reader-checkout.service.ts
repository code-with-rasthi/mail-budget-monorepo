import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { ReaderCheckout } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CheckoutTokens } from './checkout-tokens.js';
import { planProblems, type CheckoutInput } from './payments.schemas.js';
import { lockSubscriber, ReaderSubscriptionsService } from './reader-subscriptions.service.js';
import { ownerOf, StripeAccountsService } from './stripe-accounts.service.js';
import { StripeGateway } from './stripe-gateway.js';

/** Pages of the published website, made by the web app. */
const PLAN_PATH = '/subscribe/plan';
const DONE_PATH = '/subscribe/done';
/** Stripe allows 30 minutes at the least; the rest covers slow answers. */
const PAGE_OPEN_MS = 35 * 60_000;
/** After this, a request that never heard back from Stripe is over. */
const ANSWER_MS = 2 * 60_000;

/** The same answer for a forged, expired or already-known sign-up: it must not tell which. */
const invalidSession = () =>
  apiError(401, 'invalid_checkout_session', 'We can’t open the payment page from this sign-up.');
const alreadySubscribed = () =>
  apiError(409, 'already_subscribed', 'You already have a paid subscription.');
const planUnavailable = () =>
  apiError(409, 'plan_unavailable', 'This plan isn’t available any more.');
const busy = () =>
  apiError(409, 'checkout_busy', 'The payment page is already opening. Try again in a moment.');

type Site = { id: string; slug: string; name: string };
type Terms = Pick<
  ReaderCheckout,
  'planId' | 'planName' | 'billingPeriod' | 'priceCents' | 'currency' | 'trialDays' | 'stripeAccountId'
>;
const sameTerms = (checkout: ReaderCheckout, terms: Terms) =>
  (Object.keys(terms) as (keyof Terms)[]).every((key) => checkout[key] === terms[key]);

@Injectable()
export class ReaderCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeGateway,
    private readonly accounts: StripeAccountsService,
    private readonly subscriptions: ReaderSubscriptionsService,
    private readonly tokens: CheckoutTokens,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** What readers can buy now. Nothing while the owner's Stripe account can't take payments. */
  async plans(slug: string) {
    const publication = await this.publication(slug);
    return { items: publication ? await this.forSale(publication.id) : [] };
  }

  /** Whether readers can buy a plan now. Without one, nobody could open a paid post. */
  async hasPlanForSale(publicationId: string) {
    return (await this.forSale(publicationId)).length > 0;
  }

  /**
   * A token for the plan screen after a sign-up, or null when there is nothing to buy.
   * `subscriberId` is null for an address that was already known: the token then works for
   * nobody, but looks the same, so a sign-up never tells whether someone is a reader.
   */
  async offer(publicationId: string, subscriberId: string | null) {
    if (!(await this.forSale(publicationId)).length) return null;
    return this.tokens.issue(publicationId, subscriberId ?? randomUUID());
  }

  /** Whether Stripe has confirmed this reader's payment. Reading it changes nothing. */
  async status(slug: string, token: string) {
    const { subscriber } = await this.session(slug, token);
    return { paid: subscriber?.tier === 'PAID' };
  }

  /** Stripe's payment page for this reader and plan. Trying again returns the same page. */
  async start(slug: string, { token, planId, period }: CheckoutInput) {
    const { publication, subscriber } = await this.session(slug, token);
    if (!subscriber) throw invalidSession();
    const plan = await this.prisma.paidPlan.findFirst({
      where: { id: planId, publicationId: publication.id, status: 'LIVE' },
    });
    if (!plan || planProblems(plan).length) throw planUnavailable();
    const stripeAccountId = await this.accounts.readyAccount(publication.id);
    if (!stripeAccountId) throw planUnavailable();
    const terms: Terms = {
      planId,
      planName: plan.name,
      billingPeriod: period,
      priceCents: (period === 'YEARLY' ? plan.yearlyCents : plan.monthlyCents)!,
      currency: plan.currency,
      trialDays: plan.trialDays,
      stripeAccountId,
    };

    // A second turn is needed after closing a page the reader left behind.
    for (let turn = 0; turn < 3; turn++) {
      const checkout = await this.claim(publication.id, subscriber.id, terms);
      if (!checkout.stripeSessionId) {
        if (!sameTerms(checkout, terms)) throw busy();
        return { url: await this.open(checkout, publication, subscriber.email) };
      }
      const url = await this.reuse(checkout, checkout.stripeSessionId, sameTerms(checkout, terms));
      if (url) return { url };
    }
    throw busy();
  }

  /** The reader's open checkout, or a new one. One at a time, so there is only one page to pay on. */
  private claim(publicationId: string, subscriberId: string, terms: Terms) {
    return this.prisma.$transaction(async (tx) => {
      if (!(await lockSubscriber(tx, subscriberId))) throw invalidSession();
      if (await this.subscriptions.hasRunning(tx, subscriberId)) throw alreadySubscribed();
      const open = await tx.readerCheckout.findFirst({
        where: { subscriberId, closedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (open?.stripeSessionId || (open && Date.now() - open.createdAt.getTime() < ANSWER_MS))
        return open;
      if (open)
        await tx.readerCheckout.update({ where: { id: open.id }, data: { closedAt: new Date() } });
      return tx.readerCheckout.create({ data: { ...terms, publicationId, subscriberId } });
    });
  }

  /** Two clicks at once ask Stripe with the same key, and get the same page. */
  private async open(checkout: ReaderCheckout, publication: Site, email: string) {
    const origin = await this.siteOrigin(publication);
    const unanswered = { id: checkout.id, stripeSessionId: null };
    let page: { id: string; url: string };
    try {
      page = await this.stripe.createCheckout(checkout.stripeAccountId, {
        checkoutId: checkout.id,
        publicationName: publication.name,
        planName: checkout.planName,
        billingPeriod: checkout.billingPeriod,
        priceCents: checkout.priceCents,
        currency: checkout.currency,
        trialDays: checkout.trialDays,
        feePercent: this.config.get('READER_PAYMENT_FEE_PERCENT', { infer: true }),
        email,
        expiresAt: new Date(checkout.createdAt.getTime() + PAGE_OPEN_MS),
        successUrl: origin + DONE_PATH,
        cancelUrl: origin + PLAN_PATH,
      });
    } catch (err) {
      await this.prisma.readerCheckout.updateMany({ where: unanswered, data: { closedAt: new Date() } });
      throw err;
    }
    const { count } = await this.prisma.readerCheckout.updateMany({
      where: { id: checkout.id, closedAt: null },
      data: { stripeSessionId: page.id },
    });
    if (count) return page.url;
    // Given up on while Stripe was answering: nobody may pay on this page.
    await this.stripe.expireCheckout(checkout.stripeAccountId, page.id);
    throw busy();
  }

  /** The page's address if it still fits. Otherwise closes it, so another one can open. */
  private async reuse(checkout: ReaderCheckout, sessionId: string, wanted: boolean) {
    let page = await this.stripe.readCheckout(checkout.stripeAccountId, sessionId);
    if (page.status === 'open' && wanted) return page.url;
    if (page.status === 'open') {
      await this.stripe.expireCheckout(checkout.stripeAccountId, sessionId);
      // They may have paid in another tab just before.
      page = await this.stripe.readCheckout(checkout.stripeAccountId, sessionId);
      if (page.status === 'open') throw busy();
    }
    if (page.status === 'complete') {
      // Paid, and Stripe's message is still on its way.
      if (page.subscriptionId)
        await this.subscriptions.sync(checkout.stripeAccountId, page.subscriptionId);
      throw alreadySubscribed();
    }
    await this.prisma.readerCheckout.updateMany({
      where: { id: checkout.id, closedAt: null },
      data: { closedAt: new Date() },
    });
    return null;
  }

  private async session(slug: string, token: string) {
    const claims = await this.tokens.verify(token);
    const publication = claims && (await this.publication(slug));
    if (!publication || publication.id !== claims.publicationId) throw invalidSession();
    const subscriber = await this.prisma.subscriber.findUnique({
      where: { id: claims.subscriberId, publicationId: publication.id },
      select: { id: true, email: true, tier: true },
    });
    return { publication, subscriber };
  }

  private publication(slug: string) {
    return this.prisma.publication.findUnique({
      where: { slug, deletedAt: null },
      select: { id: true, slug: true, name: true },
    });
  }

  private async forSale(publicationId: string) {
    if (!this.stripe.available) return [];
    const plans = await this.prisma.paidPlan.findMany({
      where: { publicationId, status: 'LIVE' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true, monthlyCents: true, yearlyCents: true, currency: true,
        benefits: true, trialDays: true,
      },
    });
    if (!plans.length) return [];
    // The last known state is enough to show plans; checkout asks Stripe itself.
    const account = await this.prisma.stripeAccount.findUnique({
      where: { userId: await ownerOf(this.prisma, publicationId) },
      select: { status: true },
    });
    return account?.status === 'READY' ? plans : [];
  }

  /** Where readers see this website: its own domain once verified, else its free address. */
  async siteOrigin({ id, slug }: Pick<Site, 'id' | 'slug'>) {
    const own = await this.prisma.domain.findFirst({
      where: { publicationId: id, purpose: 'WEBSITE', status: 'VERIFIED' },
      orderBy: { verifiedAt: 'asc' },
      select: { hostname: true },
    });
    if (own) return `https://${own.hostname}`;
    if (this.config.get('NODE_ENV', { infer: true }) === 'production')
      return `https://${slug}.${this.config.get('SITE_DOMAIN', { infer: true })}`;
    const web = new URL(this.config.get('WEB_ORIGIN', { infer: true }));
    web.hostname = `${slug}.localhost`;
    return web.origin;
  }
}
