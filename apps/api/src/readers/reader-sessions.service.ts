import { Injectable } from '@nestjs/common';
import { TokenService } from '../auth/token.service.js';
import { reconcileSubscriberEnrollments } from '../automations/automation-reconciliation.js';
import { apiError } from '../common/errors.js';
import { ReaderCheckoutService } from '../payments/reader-checkout.service.js';
import { ReaderPlanService } from '../payments/reader-plan.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublicSitesService } from '../public-sites/public-sites.service.js';

const signedOut = () => apiError(401, 'reader_signed_out', 'Sign in first.');

/** Readers who are signed in to a publication's website. Everything is read again each time. */
@Injectable()
export class ReaderSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly checkout: ReaderCheckoutService,
    private readonly sites: PublicSitesService,
    private readonly plans: ReaderPlanService,
  ) {}

  /** The signed-in reader. A session of another publication's website doesn't count. */
  private async require(slug: string, token: string | undefined) {
    if (!token) throw signedOut();
    const session = await this.prisma.readerSession.findFirst({
      where: {
        tokenHash: this.tokens.hash(token),
        expiresAt: { gt: new Date() },
        subscriber: { publication: { slug, deletedAt: null } },
      },
      select: {
        subscriber: { select: { id: true, publicationId: true, email: true, name: true, tier: true, status: true } },
      },
    });
    if (!session) throw signedOut();
    return session.subscriber;
  }

  /** A post as this reader may read it now: whole, or still only its opening. */
  async post(slug: string, token: string | undefined, postSlug: string) {
    const { publicationId, tier } = await this.require(slug, token);
    return this.sites.postFor(publicationId, postSlug, tier);
  }

  /** What the reader sees about themselves on the website. */
  async account(slug: string, token: string | undefined) {
    const { id, name, email, tier, status } = await this.require(slug, token);
    return {
      name,
      email,
      tier,
      subscribed: status === 'ACTIVE',
      plan: await this.plans.current(id),
    };
  }

  async signOut(token: string | undefined) {
    if (token) await this.prisma.readerSession.deleteMany({ where: { tokenHash: this.tokens.hash(token) } });
  }

  /** Stops the emails. The reader stays signed in, and a paid plan goes on. */
  async unsubscribe(slug: string, token: string | undefined) {
    const { id, publicationId } = await this.require(slug, token);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.subscriber.updateMany({
        where: { id, status: 'ACTIVE' },
        data: { status: 'UNSUBSCRIBED', unsubscribedAt: now },
      });
      if (count) {
        await reconcileSubscriberEnrollments(tx, {
          publicationId,
          subscriberIds: [id],
          reason: 'unsubscribed',
          now,
        });
      }
    });
  }

  /** Lets a reader who signed up earlier use the plan screen. Null when nothing is for sale. */
  async checkoutToken(slug: string, token: string | undefined) {
    const { id, publicationId, email, tier } = await this.require(slug, token);
    return { email, tier, token: await this.checkout.offer(publicationId, id) };
  }

  async cancelPlan(slug: string, token: string | undefined, planId: string) {
    await this.plans.cancel(await this.require(slug, token), planId);
  }

  async cardPage(slug: string, token: string | undefined, planId: string) {
    return this.plans.cardPage(await this.require(slug, token), planId);
  }

  async cardSaved(slug: string, token: string | undefined, planId: string) {
    await this.plans.cardSaved(await this.require(slug, token), planId);
  }
}
