import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { Interval } from '@nestjs/schedule';
import { EmailConfig } from '../email/email.config.js';
import { SendPacer } from '../email/send-pacer.js';
import { mailErrorMessage } from '../email/subscriber-mailer.js';
import { certainlyNotSent } from '../email/welcome-emails.service.js';
import type { FormEmailOutcome, Prisma } from '../generated/prisma/client.js';
import { isMissingTable } from '../prisma/missing-table.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { FormDefinition } from './form-rules.js';
import { FormReceiversService } from './form-receivers.service.js';
import { renderFormNotification } from './notification-email.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Longer than sending one email can take. */
const CLAIM_MS = 2 * MINUTE;
/** Waits between attempts, so five attempts in all, over about 36 minutes. */
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const MAX_ATTEMPTS = RETRY_DELAYS.length + 1;
/** Emails about answers per publication, counting every receiver. */
export const MAX_NOTIFICATIONS_PER_HOUR = 100;

type Claim = { id: string; attempts: number };

/**
 * Emails a publication's receivers about new form answers.
 *
 * Saving an answer doesn't touch any of this: the worker looks for answers it hasn't seen
 * (last 24 hours) and queues one email per receiver, in one transaction. So an answer is
 * saved even when email, or this feature's own tables, are unavailable, and it is still
 * picked up later. Sending works like the welcome email: a row turns SENDING before the
 * email goes to SES and is never picked up again from there, so nobody gets it twice.
 */
@Injectable()
export class FormNotificationsService implements OnModuleDestroy {
  private readonly logger = new Logger(FormNotificationsService.name);
  private running: Promise<void> | null = null;
  private stopping = false;
  private waitingForTables = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: EmailConfig,
    private readonly receivers: FormReceiversService,
    private readonly mailer: Mailer,
    private readonly pacer: SendPacer,
  ) {}

  @Interval(2 * SECOND)
  async tick() {
    if (this.running || this.stopping || this.config.mode === 'test') return;
    this.running = this.drain();
    await this.running;
    this.running = null;
  }

  /** Lets the email being sent finish and be recorded before the database closes. */
  async onModuleDestroy() {
    this.stopping = true;
    await this.running;
  }

  /** Handles everything that is due. Never throws. */
  async drain() {
    try {
      await this.closeInterrupted();
      let busy = true;
      while (!this.stopping && busy) {
        const queued = await this.queueNext();
        const sent = await this.sendNext();
        busy = queued || sent;
      }
      this.waitingForTables = false;
    } catch (err) {
      if (!isMissingTable(err)) {
        this.logger.error(`Form email worker: ${String(err)}`);
      } else if (!this.waitingForTables) {
        this.waitingForTables = true;
        this.logger.warn('Form emails wait for the database migration');
      }
    }
  }

  /** Decides who is emailed about the oldest new answer. False when there's none. */
  async queueNext(): Promise<boolean> {
    const next = await this.prisma.$transaction(async (tx) => {
      const [answer] = await tx.$queryRaw<
        { id: string; publicationId: string }[]
      >`
        SELECT s.id, s.publication_id AS "publicationId"
        FROM form_submissions s
        WHERE s.created_at > now() - interval '24 hours'
          AND NOT EXISTS (SELECT 1 FROM form_email_checks c WHERE c.submission_id = s.id)
        ORDER BY s.created_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      if (!answer) return null;
      const { id: submissionId, publicationId } = answer;
      // One at a time per publication, so the cap is counted right.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-emails:${publicationId}`}, 0))`;
      const { enabled, receivers } = await this.receivers.load(
        tx,
        publicationId,
      );
      const active = receivers.filter(({ status }) => status === 'ACTIVE');
      const lastHour = await tx.formNotification.count({
        where: {
          publicationId,
          createdAt: { gt: new Date(Date.now() - 60 * MINUTE) },
        },
      });
      const outcome: FormEmailOutcome = !enabled
        ? 'OFF'
        : !active.length
          ? 'NO_RECEIVERS'
          : lastHour + active.length > MAX_NOTIFICATIONS_PER_HOUR
            ? 'LIMITED'
            : 'QUEUED';
      const { count } = await tx.formEmailCheck.createMany({
        data: { submissionId, outcome },
        skipDuplicates: true,
      });
      if (!count) return { publicationId, invite: null }; // another worker was first
      if (outcome === 'QUEUED')
        await tx.formNotification.createMany({
          data: active.map(({ email }) => ({
            publicationId,
            submissionId,
            email,
          })),
          skipDuplicates: true,
        });
      const invite = enabled
        ? receivers.find(({ owner, status }) => owner && status === 'PENDING')
        : undefined;
      return { publicationId, invite: invite ?? null };
    });
    if (next?.invite) {
      try {
        await this.receivers.inviteOwner(next.publicationId, next.invite);
      } catch (err) {
        this.logger.warn(
          `Couldn't ask the Owner to confirm: ${err instanceof Error ? err.name : 'unknown error'}`,
        );
      }
    }
    return !!next;
  }

  /** Claims one email that is due and handles it. False when there's none. */
  async sendNext(): Promise<boolean> {
    const [claim] = await this.prisma.$queryRaw<Claim[]>`
      UPDATE form_notifications
      SET attempts = attempts + 1,
          next_attempt_at = now() + ${`${CLAIM_MS} milliseconds`}::interval
      WHERE id = (
        SELECT id FROM form_notifications
        WHERE status = 'QUEUED' AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, attempts`;
    if (!claim) return false;
    await this.process(claim);
    return true;
  }

  /** An email whose process died while sending: it may have gone out, so it isn't sent again. */
  async closeInterrupted() {
    const { count } = await this.prisma.formNotification.updateMany({
      where: { status: 'SENDING', nextAttemptAt: { lt: new Date() } },
      data: {
        status: 'FAILED',
        error:
          'Interrupted while sending. Not sent again, to avoid a second email.',
      },
    });
    if (count) this.logger.warn(`${count} form emails were interrupted`);
  }

  private async process(claim: Claim) {
    if (this.config.mode === 'off')
      return this.fail(claim, 'Email sending isn’t configured on this server.');
    if (claim.attempts > MAX_ATTEMPTS)
      return this.fail(claim, 'Gave up after the server stopped several times.');

    // Everything below is read after the wait, so it is as fresh as it can be.
    await this.pacer.turn();
    const row = await this.prisma.formNotification.findFirst({
      where: { id: claim.id, publication: { deletedAt: null } },
      select: {
        email: true,
        publication: { select: { id: true, name: true, timezone: true } },
        submission: {
          select: {
            id: true,
            data: true,
            createdAt: true,
            form: {
              select: {
                id: true,
                name: true,
                page: { select: { title: true } },
              },
            },
            formVersion: { select: { definition: true } },
          },
        },
      },
    });
    if (!row?.submission) return this.finish(claim, { status: 'CANCELED' });
    const { email, publication, submission } = row;
    const { enabled, receivers } = await this.receivers.load(
      this.prisma,
      publication.id,
    );
    const receiver = receivers.find((entry) => entry.email === email);
    if (!enabled || receiver?.status !== 'ACTIVE')
      return this.finish(claim, { status: 'CANCELED' });

    const dashboard = new URL('/dashboard/messages', this.config.webOrigin);
    dashboard.searchParams.set('publication', publication.id);
    const message = new URL(dashboard);
    message.searchParams.set('form', submission.form.id);
    message.searchParams.set('message', submission.id);
    dashboard.hash = 'email-receivers';
    const { subject, text, html, replyTo } = renderFormNotification({
      publicationName: publication.name,
      formName: submission.form.name,
      pageName: submission.form.page?.title ?? null,
      fields: (submission.formVersion.definition as unknown as FormDefinition)
        .fields,
      values: submission.data as Record<string, unknown>,
      receivedAt: submission.createdAt,
      timeZone: publication.timezone,
      messageUrl: message.href,
      settingsUrl: dashboard.href,
      stopUrl: this.receivers.stopUrl(receiver),
    });

    // From here on it counts as sent, whatever happens to this process.
    const { count } = await this.prisma.formNotification.updateMany({
      where: {
        id: claim.id,
        status: 'QUEUED',
        attempts: claim.attempts,
        submissionId: submission.id,
      },
      data: {
        status: 'SENDING',
        nextAttemptAt: new Date(Date.now() + CLAIM_MS),
      },
    });
    if (!count) return this.finish(claim, { status: 'CANCELED' });

    let messageId: string;
    try {
      const sent = await this.mailer.send({
        from: {
          name: 'Publinn',
          address: `no-reply@${this.config.platformDomain}`,
        },
        to: email,
        ...(replyTo ? { replyTo } : {}),
        subject,
        text,
        html,
        retry: false, // attempts are counted here, and each one takes a turn
      });
      messageId = sent.providerMessageId ?? sent.messageId;
    } catch (err) {
      return certainlyNotSent(err)
        ? this.retry(claim, err)
        : this.fail(claim, mailErrorMessage(err));
    }
    await this.finish(claim, {
      status: 'SENT',
      messageId,
      sentAt: new Date(),
      error: null,
    });
  }

  private async retry(claim: Claim, err: unknown) {
    const message = mailErrorMessage(err);
    if (claim.attempts >= MAX_ATTEMPTS) return this.fail(claim, message);
    await this.finish(claim, {
      status: 'QUEUED',
      nextAttemptAt: new Date(Date.now() + RETRY_DELAYS[claim.attempts - 1]),
      error: message.slice(0, 500),
    });
  }

  private async fail(claim: Claim, message: string) {
    await this.finish(claim, {
      status: 'FAILED',
      error: message.slice(0, 500),
    });
    // The reason is in the row; it may quote an address, so it isn't logged.
    this.logger.warn(`Form email ${claim.id} failed`);
  }

  /** Only while the claim is still ours: another worker may have taken over a slow one. */
  private async finish(
    claim: Claim,
    data: Prisma.FormNotificationUpdateManyMutationInput,
  ) {
    await this.prisma.formNotification.updateMany({
      where: {
        id: claim.id,
        attempts: claim.attempts,
        status: { in: ['QUEUED', 'SENDING'] },
      },
      data,
    });
  }
}
