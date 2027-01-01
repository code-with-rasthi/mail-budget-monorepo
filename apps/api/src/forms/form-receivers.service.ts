import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { randomToken, TokenService } from '../auth/token.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { EmailConfig } from '../email/email.config.js';
import { SendPacer } from '../email/send-pacer.js';
import { certainlyNotSent } from '../email/subscriber-mailer.js';
import type { Prisma } from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { oneLine } from './notification-email.js';
import {
  MAX_RECEIVERS,
  receiverList,
  type Receiver,
} from './receiver-rules.js';

type Tx = Prisma.TransactionClient;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const CONFIRMATION_TTL_MS = 3 * DAY;
export const CONFIRMATION_RESEND_MS = 60_000;
/** Confirmation emails in 24 hours, so nobody can use us to write to strangers. */
export const MAX_CONFIRMATIONS_PER_PUBLICATION = 20;
/** The same for one address, over all publications together. */
export const MAX_CONFIRMATIONS_PER_ADDRESS = 5;

const view = ({ id, email, status, owner, member }: Receiver) => ({
  id,
  email,
  status,
  owner,
  teamMember: !!member,
});

const receiverNotFound = () =>
  apiError(404, 'receiver_not_found', 'This address is not on the list');
const invalidLink = () =>
  apiError(
    400,
    'receiver_link_invalid',
    'This link has expired or was already used.',
  );

/** A confirmation email that is recorded and still has to be sent. */
interface PendingConfirmation {
  id: string;
  email: string;
  token: string;
  publicationName: string;
}

/** Who is emailed about new form answers: one list per publication. */
@Injectable()
export class FormReceiversService {
  private readonly logger = new Logger(FormReceiversService.name);
  private readonly stopKey: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly mailer: Mailer,
    private readonly mail: EmailConfig,
    private readonly pacer: SendPacer,
    config: ConfigService<Env, true>,
  ) {
    this.stopKey = createHmac(
      'sha256',
      config.get('JWT_SECRET', { infer: true }),
    )
      .update('publinn:form-receiver-stop')
      .digest();
  }

  /** The switch and the list, as they are at this moment. */
  async load(db: Tx, publicationId: string) {
    const [settings, rows, members] = await Promise.all([
      db.formEmailSettings.findUnique({
        where: { publicationId },
        select: { enabled: true, includeOwner: true },
      }),
      db.formReceiver.findMany({ where: { publicationId } }),
      db.publicationMember.findMany({
        where: { publicationId, status: 'ACTIVE' },
        select: {
          userId: true,
          role: true,
          user: { select: { email: true, emailVerifiedAt: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      }),
    ]);
    return {
      enabled: settings?.enabled ?? true,
      receivers: receiverList(
        settings?.includeOwner ?? true,
        rows,
        members.map(({ userId, role, user }) => ({
          userId,
          role,
          email: user.email,
          emailVerified: !!user.emailVerifiedAt,
        })),
      ),
    };
  }

  async list(publicationId: string) {
    const { enabled, receivers } = await this.load(this.prisma, publicationId);
    return { enabled, max: MAX_RECEIVERS, items: receivers.map(view) };
  }

  async setEnabled(publicationId: string, enabled: boolean) {
    await this.prisma.formEmailSettings.upsert({
      where: { publicationId },
      create: { publicationId, enabled },
      update: { enabled },
    });
    return this.list(publicationId);
  }

  /** Adds an address. Unless it is a verified team member's, it gets a link to confirm first. */
  async add(publicationId: string, email: string) {
    const pending = await this.prisma.$transaction(async (tx) => {
      await lockPublication(tx, publicationId);
      const { receivers } = await this.load(tx, publicationId);
      if (receivers.some((entry) => entry.email === email))
        throw apiError(
          409,
          'receiver_exists',
          'This address is already on the list',
        );
      if (receivers.length >= MAX_RECEIVERS)
        throw apiError(
          409,
          'receiver_limit',
          `You can have up to ${MAX_RECEIVERS} addresses. Remove one first.`,
        );
      const added = { addedAt: new Date(), removedAt: null };
      await tx.formReceiver.upsert({
        where: { publicationId_email: { publicationId, email } },
        create: { publicationId, email, ...added },
        update: added,
      });
      const entry = (await this.load(tx, publicationId)).receivers.find(
        (receiver) => receiver.email === email,
      )!;
      if (entry.status === 'BOUNCED' || entry.status === 'COMPLAINED')
        throw cannotReceive();
      return entry.status === 'PENDING'
        ? this.recordConfirmation(tx, publicationId, entry)
        : null;
    });
    const confirmationSent = pending ? await this.send(pending) : null;
    return { ...(await this.list(publicationId)), confirmationSent };
  }

  async resend(publicationId: string, id: string) {
    const pending = await this.prisma.$transaction(async (tx) => {
      await lockPublication(tx, publicationId);
      const entry = await this.find(tx, publicationId, id);
      if (entry.status !== 'PENDING')
        throw apiError(
          409,
          'receiver_not_pending',
          'This address isn’t waiting for confirmation',
        );
      return this.recordConfirmation(tx, publicationId, entry);
    });
    const confirmationSent = await this.send(pending);
    return { ...(await this.list(publicationId)), confirmationSent };
  }

  /** Takes an address off the list, for good: only adding it again brings it back. */
  async remove(publicationId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockPublication(tx, publicationId);
      const { receivers } = await this.load(tx, publicationId);
      const entry = receivers.find((receiver) => receiver.id === id);
      if (!entry) throw receiverNotFound();
      const { email } = entry;
      const removed = {
        removedAt: new Date(),
        addedAt: null,
        confirmedAt: null,
        userId: null,
      };
      await tx.formReceiver.upsert({
        where: { publicationId_email: { publicationId, email } },
        create: { publicationId, email, ...removed },
        update: removed,
      });
      await this.dropLinks(tx, publicationId, email);
      // Without this, the next Owner would start receiving after a transfer.
      if (entry.owner && receivers.filter(({ owner }) => owner).length === 1)
        await tx.formEmailSettings.upsert({
          where: { publicationId },
          create: { publicationId, includeOwner: false },
          update: { includeOwner: false },
        });
    });
    return this.list(publicationId);
  }

  /** From the button on the emailed link's page. The link works once. */
  async confirm(token: string) {
    return this.prisma.$transaction(async (tx) => {
      const link = await tx.formReceiverConfirmation.findFirst({
        where: {
          tokenHash: this.tokens.hash(token),
          expiresAt: { gt: new Date() },
          publication: { deletedAt: null },
        },
        select: {
          id: true,
          publicationId: true,
          email: true,
          userId: true,
          publication: { select: { name: true } },
        },
      });
      if (!link) throw invalidLink();
      const { publicationId, email, userId } = link;
      await lockPublication(tx, publicationId);
      const { count } = await tx.formReceiverConfirmation.updateMany({
        where: { id: link.id, tokenHash: { not: null } },
        data: { tokenHash: null },
      });
      const entry = (await this.load(tx, publicationId)).receivers.find(
        (receiver) => receiver.email === email,
      );
      if (
        count !== 1 ||
        !entry ||
        (entry.status !== 'PENDING' && entry.status !== 'ACTIVE') ||
        // Sent to a team member who has left since.
        (userId && entry.member?.userId !== userId)
      )
        throw invalidLink();
      const confirmed = { confirmedAt: new Date(), stoppedAt: null, userId };
      await tx.formReceiver.upsert({
        where: { publicationId_email: { publicationId, email } },
        create: { publicationId, email, ...confirmed },
        update: confirmed,
      });
      return { publicationName: link.publication.name };
    });
  }

  /** From the button on the page linked in every email to someone who can't use the dashboard. */
  async stop(token: string) {
    const rowId = this.readStopToken(token);
    const { count } = rowId
      ? await this.prisma.formReceiver.updateMany({
          where: { id: rowId },
          data: { stoppedAt: new Date(), confirmedAt: null },
        })
      : { count: 0 };
    if (!count) throw invalidLink();
  }

  /** The page where a receiver stops these emails, or null for people who use the dashboard. */
  stopUrl({ rowId, canManage }: Receiver): string | null {
    if (!rowId || canManage) return null;
    const token = `${rowId}.${this.stopSignature(rowId)}`;
    return this.page('/contact-emails/stop', token);
  }

  /**
   * An Owner whose account address isn't verified gets one link to confirm it when the
   * first message arrives. Later ones are sent only from the dashboard.
   */
  async inviteOwner(publicationId: string, owner: Receiver) {
    if (this.mail.mode === 'off') return;
    const pending = await this.prisma.$transaction(async (tx) => {
      await lockPublication(tx, publicationId);
      const { email } = owner;
      const asked = await tx.formReceiverConfirmation.count({
        where: { publicationId, email },
      });
      if (asked) return null;
      return this.recordConfirmation(tx, publicationId, owner);
    });
    if (pending) await this.send(pending);
  }

  private async find(tx: Tx, publicationId: string, id: string) {
    const { receivers } = await this.load(tx, publicationId);
    const entry = receivers.find((receiver) => receiver.id === id);
    if (!entry) throw receiverNotFound();
    return entry;
  }

  /** Checks the limits and records a new link, which replaces earlier ones. */
  private async recordConfirmation(
    tx: Tx,
    publicationId: string,
    { email, member }: Receiver,
  ): Promise<PendingConfirmation> {
    if (this.mail.mode === 'off')
      throw apiError(
        503,
        'receiver_email_unavailable',
        'Confirmation email is unavailable right now. Please try again later.',
      );
    // Other publications may be adding the same address at this moment.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-receiver:${email}`}, 0))`;
    const now = Date.now();
    const today = { gt: new Date(now - DAY) };
    const [blocked, recent, forAddress, forPublication] = await Promise.all([
      tx.formReceiver.count({
        where: { email, blockedReason: { not: null } },
      }),
      tx.formReceiverConfirmation.count({
        where: {
          publicationId,
          email,
          createdAt: { gt: new Date(now - CONFIRMATION_RESEND_MS) },
        },
      }),
      tx.formReceiverConfirmation.count({ where: { email, createdAt: today } }),
      tx.formReceiverConfirmation.count({
        where: { publicationId, createdAt: today },
      }),
    ]);
    if (blocked) throw cannotReceive();
    if (recent)
      throw apiError(
        429,
        'receiver_confirmation_wait',
        'Wait a minute before you send this address another email.',
      );
    if (
      forAddress >= MAX_CONFIRMATIONS_PER_ADDRESS ||
      forPublication >= MAX_CONFIRMATIONS_PER_PUBLICATION
    )
      throw apiError(
        429,
        'receiver_confirmation_limit',
        'Too many confirmation emails were sent today. Try again tomorrow.',
      );
    await this.dropLinks(tx, publicationId, email);
    const token = randomToken();
    const { id, publication } = await tx.formReceiverConfirmation.create({
      data: {
        publicationId,
        email,
        userId: member?.userId ?? null,
        tokenHash: this.tokens.hash(token),
        createdAt: new Date(now),
        expiresAt: new Date(now + CONFIRMATION_TTL_MS),
      },
      select: { id: true, publication: { select: { name: true } } },
    });
    return { id, email, token, publicationName: publication.name };
  }

  private async dropLinks(tx: Tx, publicationId: string, email: string) {
    await tx.formReceiverConfirmation.updateMany({
      where: { publicationId, email, tokenHash: { not: null } },
      data: { tokenHash: null },
    });
  }

  /** False when it couldn't be sent. The address stays on the list, so it can be sent again. */
  private async send(pending: PendingConfirmation): Promise<boolean> {
    const name = safeName(pending.publicationName);
    const link = this.page('/contact-emails/confirm', pending.token);
    try {
      await this.pacer.turn();
      const { providerMessageId, messageId } = await this.mailer.send({
        from: {
          name: 'Publinn',
          address: `no-reply@${this.mail.platformDomain}`,
        },
        to: pending.email,
        subject: 'Confirm that you want to receive website messages',
        // Text only: SES rewrites links in HTML for click tracking, and this link is a secret.
        text: `${name} wants to send messages from its website’s contact forms to this address.\n\nOpen this link and press the button to agree. It works once and expires in 3 days:\n\n${link}\n\nIf you did not expect this, ignore this email. You won’t receive any messages.`,
        // Whether the link went out must be certain after the last attempt, so nothing unclear is repeated.
        retry: { attempts: 3, retryIf: certainlyNotSent },
      });
      await this.prisma.formReceiverConfirmation.updateMany({
        where: { id: pending.id },
        data: { messageId: providerMessageId ?? messageId },
      });
      return true;
    } catch (err) {
      // The name only: an error message could quote the address and its link.
      this.logger.error(
        `Receiver confirmation email failed: ${err instanceof Error ? err.name : 'unknown error'}`,
      );
      // Nobody has this link, so it doesn't count and can be sent again right away.
      if (certainlyNotSent(err))
        await this.prisma.formReceiverConfirmation.deleteMany({
          where: { id: pending.id },
        });
      return false;
    }
  }

  /** Tokens go in the fragment, which browsers never send to servers or in referrers. */
  private page(path: string, token: string) {
    const url = new URL(path, this.mail.webOrigin);
    url.hash = new URLSearchParams({ token }).toString();
    return url.href;
  }

  private stopSignature(rowId: string) {
    return createHmac('sha256', this.stopKey).update(rowId).digest('base64url');
  }

  private readStopToken(token: string): string | null {
    const [rowId, signature] = token.split('.');
    if (!/^[0-9a-f-]{36}$/.test(rowId ?? '') || !signature) return null;
    const given = Buffer.from(signature);
    const expected = Buffer.from(this.stopSignature(rowId));
    return given.length === expected.length && timingSafeEqual(given, expected)
      ? rowId
      : null;
  }
}

const cannotReceive = () =>
  apiError(
    409,
    'receiver_blocked',
    'Emails to this address bounced or were marked as spam, so we can’t send to it.',
  );

/**
 * A publication's name in an email to someone who may never have heard of it. A name that
 * holds a web address is left out, so it can't be used to advertise a link.
 */
export function safeName(name: string) {
  const line = oneLine(name, 80);
  return !line || /:\/\/|\bwww\.|[\p{L}\p{N}]\.\p{L}{2,}/iu.test(line)
    ? 'A publication on Publinn'
    : `“${line}”`;
}
