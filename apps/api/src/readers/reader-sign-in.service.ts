import { Injectable, Logger } from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { randomToken, TokenService } from '../auth/token.service.js';
import { apiError } from '../common/errors.js';
import { EmailConfig } from '../email/email.config.js';
import { nameWithoutLink } from '../forms/notification-email.js';
import { ReaderCheckoutService } from '../payments/reader-checkout.service.js';
import { lockSubscriber } from '../payments/reader-subscriptions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import { SubscribersService } from '../subscribers/subscribers.service.js';
import type { RequestLinkInput } from './readers.schemas.js';
import { safeReturnPath } from './return-path.js';

export const SIGN_IN_LINK_TTL_MS = 30 * 60_000;
export const READER_SESSION_TTL_MS = 90 * 24 * 60 * 60_000;
/** Repeat requests inside this window send nothing, so nobody can flood an inbox. */
export const LINK_RESEND_MS = 60_000;
export const LINKS_PER_HOUR = 5;
const HOUR_MS = 60 * 60_000;

/** The same answer for a forged, used, expired or foreign link. */
const invalidLink = () =>
  apiError(400, 'sign_in_link_invalid', 'This link has expired or was already used.');

type Site = { id: string; slug: string; name: string };

/** Signs readers in to one publication's website with a link in an email. */
@Injectable()
export class ReaderSignInService {
  private readonly logger = new Logger(ReaderSignInService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly mailer: Mailer,
    private readonly config: EmailConfig,
    private readonly subscribers: SubscribersService,
    private readonly checkout: ReaderCheckoutService,
  ) {}

  /**
   * Emails a link, and returns before anything about the address is known: neither the
   * answer nor its timing shows who is a reader. Failures are only logged for that reason.
   */
  async request(slug: string, input: RequestLinkInput) {
    if (this.config.mode === 'off')
      throw apiError(503, 'sign_in_unavailable', 'Signing in is unavailable right now. Please try again later.');
    const site = await this.prisma.publication.findUnique({
      where: { slug, deletedAt: null, website: { is: { publishedVersionId: { not: null } } } },
      select: { id: true, slug: true, name: true },
    });
    if (!site) throw apiError(404, 'public_page_not_found', 'Published website not found');
    void this.sendLink(site, input).catch((err: unknown) => {
      // The name only: an error message could quote the address and its link.
      this.logger.error(`Reader sign-in email failed: ${err instanceof Error ? err.name : 'unknown error'}`);
    });
  }

  private async sendLink(site: Site, { email, returnTo, subscribe }: RequestLinkInput) {
    // Whoever is on this list gets no email of any kind, and isn't taken off it here.
    const [blocked] = await this.prisma.$queryRaw<unknown[]>(lookupDoNotSendQuery(site.id, email));
    if (blocked) return;
    const find = () =>
      this.prisma.subscriber.findUnique({
        where: { publicationId_email: { publicationId: site.id, email } },
        select: { id: true, status: true },
      });
    let reader = await find();
    if (!reader && subscribe) {
      await this.subscribers.addFromWebsite(site.id, email);
      reader = await find();
    }
    // Someone who unsubscribed can still sign in, and stays unsubscribed.
    if (!reader || (reader.status !== 'ACTIVE' && reader.status !== 'UNSUBSCRIBED')) return;

    const token = randomToken();
    const tokenHash = this.tokens.hash(token);
    if (!(await this.saveLink(reader.id, tokenHash, safeReturnPath(returnTo)))) return;

    // The website's own address, never the one in the request. The token is in the fragment,
    // which browsers keep to themselves: it reaches no log and no other site.
    const link = `${await this.checkout.siteOrigin(site)}/subscribe/sign-in#token=${token}`;
    // Writers choose the name, and this goes out from the platform's own domain.
    const siteName = nameWithoutLink(site.name);
    const name = siteName ?? 'a publication on Publinn';
    try {
      await this.mailer.send({
        from: { name: siteName ?? 'Publinn', address: `no-reply@${this.config.platformDomain}` },
        to: email,
        subject: `Sign in to ${name}`,
        // Text only: SES rewrites links in HTML for click tracking, and this link is a secret.
        text: `Open this link to sign in to ${name}. It works once and expires in 30 minutes:\n\n${link}\n\nIf you did not ask for this, you can ignore this email.`,
      });
    } catch (err) {
      // Nobody has this link, so don't make them wait to ask for another.
      await this.prisma.readerSignInLink.deleteMany({ where: { tokenHash } });
      throw err;
    }
  }

  /** False when this reader was sent a link just now, or many in the last hour. */
  private saveLink(subscriberId: string, tokenHash: string, returnPath: string) {
    return this.prisma.$transaction(async (tx) => {
      // One request at a time per reader, so two at once can't both pass the count.
      if (!(await lockSubscriber(tx, subscriberId))) return false;
      const now = Date.now();
      await tx.readerSignInLink.deleteMany({
        where: { subscriberId, createdAt: { lt: new Date(now - 24 * HOUR_MS) } },
      });
      const recent = await tx.readerSignInLink.findMany({
        where: { subscriberId, createdAt: { gt: new Date(now - HOUR_MS) } },
        select: { createdAt: true },
      });
      if (
        recent.length >= LINKS_PER_HOUR ||
        recent.some(({ createdAt }) => createdAt.getTime() > now - LINK_RESEND_MS)
      )
        return false;
      await tx.readerSignInLink.create({
        data: {
          subscriberId, tokenHash, returnPath,
          createdAt: new Date(now),
          expiresAt: new Date(now + SIGN_IN_LINK_TTL_MS),
        },
      });
      return true;
    });
  }

  /** Uses up a link of this website, after the reader pressed the button on its page. */
  async confirm(slug: string, linkToken: string) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const link = await tx.readerSignInLink.findFirst({
        where: {
          tokenHash: this.tokens.hash(linkToken),
          subscriber: { publication: { slug, deletedAt: null } },
        },
        select: { id: true, subscriberId: true, returnPath: true },
      });
      if (!link) throw invalidLink();
      // Only one request can mark the row, so the link works once.
      const { count } = await tx.readerSignInLink.updateMany({
        where: { id: link.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (count !== 1) throw invalidLink();
      const { subscriberId, returnPath } = link;
      await tx.readerSignInLink.updateMany({ where: { subscriberId, usedAt: null }, data: { usedAt: now } });
      await tx.readerSession.deleteMany({ where: { subscriberId, expiresAt: { lte: now } } });
      const token = randomToken();
      const expiresAt = new Date(now.getTime() + READER_SESSION_TTL_MS);
      await tx.readerSession.create({ data: { subscriberId, tokenHash: this.tokens.hash(token), expiresAt } });
      return { token, expiresAt, returnTo: returnPath };
    });
  }
}
