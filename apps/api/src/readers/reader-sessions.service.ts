import { Injectable } from '@nestjs/common';
import { TokenService } from '../auth/token.service.js';
import { apiError } from '../common/errors.js';
import { ReaderCheckoutService } from '../payments/reader-checkout.service.js';
import { tierFor } from '../payments/reader-subscription-state.js';
import { PrismaService } from '../prisma/prisma.service.js';

const signedOut = () => apiError(401, 'reader_signed_out', 'Sign in first.');

/** Readers who are signed in to a publication's website. Everything is read again each time. */
@Injectable()
export class ReaderSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly checkout: ReaderCheckoutService,
  ) {}

  /** The signed-in reader, or null. A session of another publication's website doesn't count. */
  async find(publication: { slug: string } | { id: string }, token: string | undefined) {
    if (!token) return null;
    const session = await this.prisma.readerSession.findFirst({
      where: {
        tokenHash: this.tokens.hash(token),
        expiresAt: { gt: new Date() },
        subscriber: { publication: { ...publication, deletedAt: null } },
      },
      select: {
        subscriber: { select: { id: true, publicationId: true, email: true, name: true, tier: true, status: true } },
      },
    });
    return session?.subscriber ?? null;
  }

  private async require(slug: string, token: string | undefined) {
    const reader = await this.find({ slug }, token);
    if (!reader) throw signedOut();
    return reader;
  }

  /** What the reader sees about themselves on the website. */
  async account(slug: string, token: string | undefined) {
    const { id, name, email, tier, status } = await this.require(slug, token);
    const subscriptions = await this.prisma.readerSubscription.findMany({
      where: { subscriberId: id },
      orderBy: { createdAt: 'desc' },
      select: { planName: true, status: true, cancelsAt: true },
    });
    const running = subscriptions.find((row) => tierFor([row.status]) === 'PAID');
    return {
      name,
      email,
      tier,
      subscribed: status === 'ACTIVE',
      plan: running
        ? { name: running.planName, paymentFailed: running.status === 'PAST_DUE', cancelsAt: running.cancelsAt }
        : null,
    };
  }

  async signOut(token: string | undefined) {
    if (token) await this.prisma.readerSession.deleteMany({ where: { tokenHash: this.tokens.hash(token) } });
  }

  /** Stops the emails. The reader stays signed in, and a paid plan goes on. */
  async unsubscribe(slug: string, token: string | undefined) {
    const { id } = await this.require(slug, token);
    await this.prisma.subscriber.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() },
    });
  }

  /** Lets a reader who signed up earlier use the plan screen. Null when nothing is for sale. */
  async checkoutToken(slug: string, token: string | undefined) {
    const { id, publicationId, email } = await this.require(slug, token);
    return { email, token: await this.checkout.offer(publicationId, id) };
  }
}
