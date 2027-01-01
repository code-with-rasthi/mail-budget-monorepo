import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { AssetsService } from '../assets/assets.service.js';
import { lockAutomationRegistryShared } from '../automations/automation-registry-lock.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import { contended, poolExhausted, timedOut } from '../segments/segment-errors.js';
import { EmailConfig } from './email.config.js';
import { NewsletterRenderer, RenderError } from './newsletter-renderer.js';
import { SendPacer } from './send-pacer.js';
import { SenderDomainsService } from './sender-domains.service.js';
import { siteAddress, websiteDomain } from './site-address.js';
import {
  certainlyNotSent,
  mailErrorMessage,
  SubscriberMailer,
} from './subscriber-mailer.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Longer than rendering and sending one email can take. */
const CLAIM_MS = 2 * MINUTE;
/** Waits between attempts, so five attempts in all, over about 36 minutes. */
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const MAX_ATTEMPTS = RETRY_DELAYS.length + 1;
/** While the owner's plan pauses emails: how often to look again, and when a welcome is too late. */
const PAUSED_RECHECK = 10 * MINUTE;
const PAUSED_AT_MOST = 3 * 24 * 60 * MINUTE;

/** Still wanted: checked before rendering, and again in the update right before sending. */
const WANTED = {
  subscriber: { is: { status: 'ACTIVE' } },
  publication: {
    is: {
      deletedAt: null,
      emailSettings: { is: { welcomeEmailEnabled: true } },
    },
  },
} satisfies Prisma.WelcomeEmailWhereInput;

type Claim = { subscriberId: string; attempts: number };

/**
 * Sends the publication's welcome email to new website subscribers.
 *
 * SubscribersService queues a row in the same transaction as the new subscriber. A worker
 * in this process renders the design as it is saved at that moment and sends it. The row
 * turns SENDING before the email goes to SES and is never picked up again from there, so
 * a crash or an unclear answer can lose an email but never send it twice. Failures where
 * SES certainly didn't take the email are tried again a few times.
 */
@Injectable()
export class WelcomeEmailsService implements OnModuleDestroy {
  private readonly logger = new Logger(WelcomeEmailsService.name);
  private running: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: EmailConfig,
    private readonly renderer: NewsletterRenderer,
    private readonly senders: SenderDomainsService,
    private readonly mailer: SubscriberMailer,
    private readonly pacer: SendPacer,
    private readonly assets: AssetsService,
    private readonly publinnPlans: PublinnPlansService,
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

  private async drain() {
    try {
      await this.closeInterrupted();
      while (!this.stopping && (await this.work())) {
        // keep going while emails are due
      }
    } catch (err) {
      // The database is down, say: the claim runs out and the email is picked up again.
      this.logger.error(`Welcome email worker: ${String(err)}`);
    }
  }

  /** Claims one email that is due and handles it. False when there's none. */
  async work(): Promise<boolean> {
    const [claim] = await this.prisma.$queryRaw<Claim[]>`
      UPDATE welcome_emails
      SET attempts = attempts + 1,
          next_attempt_at = now() + ${`${CLAIM_MS} milliseconds`}::interval
      WHERE subscriber_id = (
        SELECT subscriber_id FROM welcome_emails
        WHERE status = 'QUEUED' AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING subscriber_id AS "subscriberId", attempts`;
    if (!claim) return false;
    await this.process(claim);
    return true;
  }

  /** An email whose process died while sending: it may have gone out, so it isn't sent again. */
  async closeInterrupted() {
    const { count } = await this.prisma.welcomeEmail.updateMany({
      where: { status: 'SENDING', nextAttemptAt: { lt: new Date() } },
      data: {
        status: 'FAILED',
        error:
          'Interrupted while sending. Not sent again, to avoid a second email.',
      },
    });
    if (count) this.logger.warn(`${count} welcome emails were interrupted`);
  }

  private async process(claim: Claim) {
    if (this.config.mode === 'off')
      return this.fail(claim, 'Email sending isn’t configured on this server.');
    if (claim.attempts > MAX_ATTEMPTS)
      return this.fail(
        claim,
        'Gave up after the server stopped several times.',
      );

    const row = await this.prisma.welcomeEmail.findFirst({
      where: { subscriberId: claim.subscriberId, ...WANTED },
      select: {
        createdAt: true,
        subscriber: {
          select: { id: true, email: true, name: true, subscribedAt: true },
        },
        publication: {
          select: {
            id: true,
            name: true,
            slug: true,
            domains: websiteDomain,
            logo: { select: { storageKey: true } },
            emailSettings: {
              select: {
                mailingAddress: true,
                welcomeEmailSubject: true,
                welcomeEmailBody: true,
                welcomeEmailDesign: true,
              },
            },
          },
        },
      },
    });
    if (!row) return this.finish(claim, { status: 'CANCELED' });
    const { subscriber, publication } = row;
    if (await this.publinnPlans.emailsPaused(publication.id))
      return this.pause(claim, publication.id);
    const settings = publication.emailSettings!;

    let rendered, sender;
    try {
      rendered = await this.renderer.renderWelcome({
        welcome: {
          subject: settings.welcomeEmailSubject,
          body: settings.welcomeEmailBody,
          design: settings.welcomeEmailDesign,
        },
        publication: {
          name: publication.name,
          logoUrl: publication.logo
            ? this.assets.urlFor(publication.logo.storageKey)
            : null,
          mailingAddress: settings.mailingAddress,
        },
        siteUrl: siteAddress(publication, this.config.platformDomain),
        baseUrl: this.config.webOrigin,
      });
      sender = await this.senders.senderFor(publication.id);
    } catch (err) {
      if (err instanceof RenderError) return this.fail(claim, err.message);
      return this.retry(claim, publication.id, err); // the web app is down or restarting
    }

    await this.pacer.turn();
    // Hold the shared registry lock only across the final QUEUED -> SENDING claim, never
    // across rendering, pacing or mail provider I/O (§5 cutover invariant). Record the
    // publication's REPLACE version ids present at claim time so retry() can cancel if a
    // new REPLACE version activates while this row is in SENDING, without falsely canceling
    // when undo reopens the same version on a new generation.
    // If waiting on the registry lock times out or contends before claiming, release the
    // attempt back to QUEUED (never overwriting CANCELED) so the worker retries shortly later.
    let claimResult: { replacedBefore: string[] } | null;
    try {
      claimResult = await this.prisma.$transaction(
        async (tx) => {
          await lockAutomationRegistryShared(tx, publication.id);
          const { count } = await tx.welcomeEmail.updateMany({
            where: {
              subscriberId: claim.subscriberId,
              status: 'QUEUED',
              attempts: claim.attempts,
              ...WANTED,
            },
            data: {
              status: 'SENDING',
              nextAttemptAt: new Date(Date.now() + CLAIM_MS),
            },
          });
          if (!count) return null;
          const existingReplaces = await tx.automationActivationGeneration.findMany({
            where: { publicationId: publication.id, welcomePolicy: 'REPLACE', version: { inheritedWelcomePolicy: false } },
            select: { versionId: true },
            distinct: ['versionId'],
          });
          return { replacedBefore: existingReplaces.map((g) => g.versionId) };
        },
        { maxWait: 10_000, timeout: 15_000 },
      );
    } catch (err) {
      if (contended(err) || timedOut(err) || poolExhausted(err)) {
        const expiredBefore = new Date(Date.now() - PAUSED_AT_MOST);
        if (row.createdAt < expiredBefore) {
          await this.prisma.welcomeEmail.updateMany({
            where: {
              subscriberId: claim.subscriberId,
              attempts: claim.attempts,
              status: 'QUEUED',
            },
            data: {
              status: 'CANCELED',
              error: 'Welcome email timed out waiting to send.',
            },
          });
          return;
        }
        await this.prisma.welcomeEmail.updateMany({
          where: {
            subscriberId: claim.subscriberId,
            attempts: claim.attempts,
            status: 'QUEUED',
          },
          data: {
            attempts: Math.max(0, claim.attempts - 1),
            nextAttemptAt: new Date(Date.now() + 2 * SECOND),
          },
        });
        return;
      }
      throw err;
    }
    if (!claimResult) return this.finish(claim, { status: 'CANCELED' });

    let messageId: string;
    try {
      messageId = await this.mailer.send(
        {
          publicationId: publication.id,
          from: { name: sender.name, address: sender.address },
          replyTo: sender.replyTo,
          subject:
            tidyPlaceholders(rendered.subject)
              .replaceAll('{{unsubscribe_url}}', '')
              .trim() || `Welcome to ${publication.name}`,
          html: tidyPlaceholders(rendered.html),
        },
        subscriber,
        { retry: false }, // attempts are counted here, and each one takes a turn
      );
    } catch (err) {
      return certainlyNotSent(err)
        ? this.retry(claim, publication.id, err, claimResult.replacedBefore)
        : this.fail(claim, mailErrorMessage(err));
    }
    await this.finish(claim, {
      status: 'SENT',
      messageId,
      sentAt: new Date(),
      error: null,
    });
  }

  /** Nobody loses a welcome email over a few hours; after some days it makes no sense any more. */
  private async pause(claim: Claim, publicationId: string) {
    await this.finish(claim, { attempts: claim.attempts - 1 });
    const expiredBefore = new Date(Date.now() - PAUSED_AT_MOST);
    const recheckAt = new Date(Date.now() + PAUSED_RECHECK);
    // Lock QUEUED rows in subscriber_id order to match activation and avoid deadlocks.
    await this.prisma.$executeRaw`
      WITH targets AS (
        SELECT subscriber_id FROM welcome_emails
        WHERE publication_id = ${publicationId}::uuid
          AND status = 'QUEUED'::"WelcomeEmailStatus"
          AND created_at < ${expiredBefore}
        ORDER BY subscriber_id
        FOR UPDATE
      )
      UPDATE welcome_emails
      SET status = 'CANCELED'::"WelcomeEmailStatus",
          error = 'Emails were paused by the subscriber limit of the Publinn plan.'
      WHERE subscriber_id IN (SELECT subscriber_id FROM targets)
    `;
    await this.prisma.$executeRaw`
      WITH targets AS (
        SELECT subscriber_id FROM welcome_emails
        WHERE publication_id = ${publicationId}::uuid
          AND status = 'QUEUED'::"WelcomeEmailStatus"
        ORDER BY subscriber_id
        FOR UPDATE
      )
      UPDATE welcome_emails
      SET next_attempt_at = ${recheckAt}
      WHERE subscriber_id IN (SELECT subscriber_id FROM targets)
    `;
  }

  private async retry(claim: Claim, publicationId: string, err: unknown, replacedBefore?: string[]) {
    const message = mailErrorMessage(err);
    if (claim.attempts >= MAX_ATTEMPTS) return this.fail(claim, message);
    const nextAttemptAt = new Date(Date.now() + RETRY_DELAYS[claim.attempts - 1]);
    // Serialize every transition back to QUEUED with activation/welcome settings. Retry
    // transient DB failures so a confirmed non-acceptance is never stranded in SENDING.
    const dbRetryDelays = [50, 100, 200, 400];
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.prisma.$transaction(
          async (tx) => {
            await lockAutomationRegistryShared(tx, publicationId);
            const replacedSinceClaim =
              replacedBefore !== undefined
                ? (await tx.automationActivationGeneration.findFirst({
                    where: {
                      publicationId,
                      welcomePolicy: 'REPLACE',
                      version: { inheritedWelcomePolicy: false },
                      ...(replacedBefore.length ? { versionId: { notIn: replacedBefore } } : {}),
                    },
                    select: { id: true },
                  })) !== null
                : false;

            const { count } = replacedSinceClaim
              ? { count: 0 }
              : await tx.welcomeEmail.updateMany({
                  where: {
                    subscriberId: claim.subscriberId,
                    attempts: claim.attempts,
                    status: { in: ['QUEUED', 'SENDING'] },
                    ...WANTED,
                  },
                  data: {
                    status: 'QUEUED',
                    nextAttemptAt,
                    error: message.slice(0, 500),
                  },
                });
            if (!count) {
              await tx.welcomeEmail.updateMany({
                where: {
                  subscriberId: claim.subscriberId,
                  attempts: claim.attempts,
                  status: { in: ['QUEUED', 'SENDING'] },
                },
                data: { status: 'CANCELED' },
              });
            }
          },
          { maxWait: 10_000, timeout: 15_000 },
        );
        return;
      } catch (dbErr) {
        if (attempt >= dbRetryDelays.length) throw dbErr;
        await new Promise((r) => setTimeout(r, dbRetryDelays[attempt]));
      }
    }
  }

  private async fail(claim: Claim, message: string) {
    await this.finish(claim, {
      status: 'FAILED',
      error: message.slice(0, 500),
    });
    this.logger.warn(
      `Welcome email to subscriber ${claim.subscriberId} failed: ${message}`,
    );
  }

  /** Only while the claim is still ours: another worker may have taken over a slow one. */
  private async finish(
    claim: Claim,
    data: Prisma.WelcomeEmailUpdateManyMutationInput,
  ) {
    await this.prisma.welcomeEmail.updateMany({
      where: {
        subscriberId: claim.subscriberId,
        attempts: claim.attempts,
        status: { in: ['QUEUED', 'SENDING'] },
      },
      data,
    });
  }
}

/**
 * Leaves only the placeholders we fill in. `{{ First_Name }}` still works; one we don't
 * know, such as `{{company}}`, is removed rather than shown to the reader. Links may hold
 * them percent-encoded. The unsubscribe address only stays where it is all of a link.
 */
export function tidyPlaceholders(text: string) {
  return text.replace(
    /(?:\{\{|%7B%7B)([^{}<>%]*)(?:\}\}|%7D%7D)/gi,
    (found, name: string, at: number) => {
      const known = name.trim().toLowerCase();
      if (known === 'first_name') return '{{first_name}}';
      const wholeLink =
        text.startsWith(' href="', at - 7) && text[at + found.length] === '"';
      return known === 'unsubscribe_url' && wholeLink
        ? '{{unsubscribe_url}}'
        : '';
    },
  );
}
