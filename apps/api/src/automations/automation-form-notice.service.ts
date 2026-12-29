import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { Interval } from '@nestjs/schedule';
import { randomToken } from '../auth/token.service.js';
import type { Env } from '../config/env.js';
import { EmailConfig } from '../email/email.config.js';
import { SendPacer } from '../email/send-pacer.js';
import { safeName } from '../forms/form-receivers.service.js';
import type { FormDefinition } from '../forms/form-rules.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import { FORM_PROOF_TAG } from './automation-feedback.js';
import {
  boundFieldsEqual,
  extractVerifiedSubmissionInput,
  FORM_EVENT_RETENTION_MS,
  FORM_NOTICE_MAX_AGE_MS,
  FORM_PROOF_PURPOSE,
  FORM_PROOF_TTL_MS,
  FORM_THROTTLE_RETENTION_MS,
  formTriggerBinding,
  globalEmailHash,
  hashProofToken,
  isFormConfirmationReady,
  MAX_FORM_PROOFS_PER_ADDRESS_DAY,
  MAX_FORM_PROOFS_PER_IP_HOUR,
  MAX_FORM_PROOFS_PER_PUBLICATION_HOUR,
  reconcileUnavailableForms,
  type FormEventTarget,
} from './automation-form-trigger.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { errorName, sendFailure } from './automation-send-errors.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';

type Tx = Prisma.TransactionClient;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CLAIM_MS = 2 * MINUTE;
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const MAX_ATTEMPTS = RETRY_DELAYS.length + 1;
const RECONCILE_INTERVAL_MS = MINUTE;
const EVENTS_PER_PASS = 25;

type EventClaim = {
  id: string;
  publicationId: string;
  formId: string;
  formVersionId: string;
  submissionId: string | null;
  emailHash: Uint8Array | null;
  ipHash: string | null;
  targets: Prisma.JsonValue;
  subscriberId: string | null;
  consentEpoch: number | null;
  submittedAt: Date;
  attempts: number;
};

type ProofClaim = {
  id: string;
  publicationId: string;
  subscriberId: string;
  emailHash: Uint8Array;
  submittedAt: Date;
  attempts: number;
};

type PreparedSend = {
  email: string;
  publicationName: string;
  token: string;
  confirmationBaseUrl: string;
};

/**
 * Plain-English verification notice: no form answers, no marketing, text only (so SES
 * never rewrites the secret link for click tracking). The proof lives in the URL fragment.
 */
export function renderFormVerificationEmail(input: {
  publicationName: string;
  confirmationBaseUrl: string;
  token: string;
}): { subject: string; text: string; link: string } {
  const url = new URL(input.confirmationBaseUrl);
  url.hash = new URLSearchParams({ token: input.token }).toString();
  const name = safeName(input.publicationName);
  return {
    subject: 'Confirm your form request',
    link: url.href,
    text:
      `Someone entered this email address on a form for ${name} and asked to receive an automated follow-up.\n\n` +
      `Open this link within 30 minutes to confirm it was you:\n\n${url.href}\n\n` +
      'This link works once. If you did not submit this form, ignore this email and nothing will be sent.',
  };
}

function parseEventTargets(raw: Prisma.JsonValue): FormEventTarget[] {
  if (!Array.isArray(raw)) return [];
  const out: FormEventTarget[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    if (
      typeof t.automationId === 'string' &&
      typeof t.versionId === 'string' &&
      typeof t.generationId === 'string' &&
      typeof t.generation === 'number' &&
      typeof t.emailFieldId === 'string' &&
      typeof t.consentFieldId === 'string'
    ) {
      out.push({
        automationId: t.automationId,
        versionId: t.versionId,
        generationId: t.generationId,
        generation: t.generation,
        emailFieldId: t.emailFieldId,
        consentFieldId: t.consentFieldId,
      });
    }
  }
  return out;
}

/**
 * Turns opted-in form submission events into single-per-(submission, address) proofs with
 * persistent throttle accounting, dispatches verification notices via the shared mail transport
 * and pacer under strict send-error classification, and runs periodic form reconciliation.
 */
@Injectable()
export class AutomationFormNoticeService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationFormNoticeService.name);
  private running: Promise<void> | null = null;
  private stopping = false;
  private lastReconciledAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: EmailConfig,
    private readonly mailer: Mailer,
    private readonly pacer: SendPacer,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  @Interval(2 * SECOND)
  async tick() {
    if (this.running || this.stopping || this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.running = this.drain();
    await this.running;
    this.running = null;
  }

  async onModuleDestroy() {
    this.stopping = true;
    await this.running;
  }

  private async drain() {
    try {
      const now = this.clock();
      if (Math.abs(now.getTime() - this.lastReconciledAt) >= RECONCILE_INTERVAL_MS) {
        this.lastReconciledAt = now.getTime();
        await reconcileUnavailableForms(this.prisma, now);
      }
      while (!this.stopping && (await this.runPass())) {
        // keep going while events or notices are due
      }
    } catch (err) {
      this.logger.error(`Form verification worker: ${errorName(err)}`);
    }
  }

  /** Periodic reconciliation hook (also callable directly by tests with injected time). */
  reconcileForms(now = this.clock()): Promise<number> {
    return reconcileUnavailableForms(this.prisma, now);
  }

  /**
   * Processes pending opted-in form events into proofs, then claims and dispatches at most one
   * due verification notice. Returns total events processed + notices dispatched.
   */
  async runPass(at?: Date): Promise<number> {
    const events = await this.processEvents(at);
    const notices = await this.dispatchNext(at);
    return events + notices;
  }

  /**
   * Worker step that turns pending AutomationFormEvent rows into AutomationFormProof rows.
   * Lock order: registry -> publication throttle -> distinct address locks sorted -> IP lock once
   * -> form_submissions (FOR KEY SHARE) -> subscribers (FOR KEY SHARE) -> automation_form_events.
   * Charges both publication and IP intake allowances for every opted-in event before membership lookup.
   */
  async processEvents(at?: Date): Promise<number> {
    const clock = at ? () => at : this.clock;
    const startNow = clock();
    const maxAgeCutoff = new Date(startNow.getTime() - FORM_NOTICE_MAX_AGE_MS);
    await this.prisma.automationFormEvent.updateMany({
      where: { status: 'PENDING', submittedAt: { lte: maxAgeCutoff } },
      data: {
        status: 'EXPIRED',
        processedAt: startNow,
        subscriberId: null,
        consentEpoch: null,
        emailHash: null,
        submissionId: null,
      },
    });
    await this.prisma.automationFormEvent.deleteMany({
      where: {
        status: { in: ['PROCESSED', 'EXPIRED'] },
        processedAt: { lt: new Date(startNow.getTime() - FORM_EVENT_RETENTION_MS) },
      },
    });
    await this.prisma.automationFormThrottleEvent.deleteMany({
      where: { createdAt: { lt: new Date(startNow.getTime() - FORM_THROTTLE_RETENTION_MS) } },
    });

    if (!isFormConfirmationReady(this.config)) return 0;

    const claims = await this.prisma.$queryRaw<EventClaim[]>`
      UPDATE automation_form_events
      SET attempts = attempts + 1,
          next_attempt_at = ${new Date(startNow.getTime() + CLAIM_MS)}
      WHERE id = ANY(ARRAY(
        SELECT id FROM automation_form_events
        WHERE status = 'PENDING'::"AutomationFormEventStatus"
          AND next_attempt_at <= ${startNow}
        ORDER BY submitted_at, id
        LIMIT ${EVENTS_PER_PASS}
        FOR UPDATE SKIP LOCKED
      ))
      RETURNING id, publication_id AS "publicationId", form_id AS "formId",
        form_version_id AS "formVersionId", submission_id AS "submissionId",
        email_hash AS "emailHash", ip_hash AS "ipHash", targets,
        subscriber_id AS "subscriberId", consent_epoch AS "consentEpoch",
        submitted_at AS "submittedAt", attempts`;

    for (const claim of claims) {
      if (this.stopping) break;
      try {
        await this.processOneEvent(claim, clock);
      } catch (err) {
        const failNow = clock();
        this.logger.warn(`Form event ${claim.id} failed (${errorName(err)})`);
        const delay = RETRY_DELAYS[claim.attempts - 1];
        await this.prisma.automationFormEvent.updateMany({
          where: { id: claim.id, status: 'PENDING', attempts: claim.attempts },
          data:
            delay !== undefined && claim.submittedAt.getTime() + FORM_NOTICE_MAX_AGE_MS > failNow.getTime()
              ? { nextAttemptAt: new Date(failNow.getTime() + delay) }
              : {
                  status: 'EXPIRED',
                  processedAt: failNow,
                  subscriberId: null,
                  consentEpoch: null,
                  emailHash: null,
                  submissionId: null,
                },
        });
      }
    }
    return claims.length;
  }

  private processOneEvent(claim: EventClaim, clock: () => Date) {
    const initialEmailHashHex = claim.emailHash ? Buffer.from(claim.emailHash).toString('hex') : null;
    const distinctAddresses = initialEmailHashHex ? [initialEmailHashHex].toSorted() : [];

    return this.prisma.$transaction(async (tx) => {
      // Documented lock order:
      // registry -> pub throttle -> distinct address locks sorted -> IP lock once
      // -> form_submissions (FOR KEY SHARE) -> subscribers (FOR KEY SHARE) -> automation_form_events (FOR UPDATE)
      await lockAutomationRegistryShared(tx, claim.publicationId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-proof-pub:${claim.publicationId}`}, 0))`;
      for (const addrHash of distinctAddresses) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-proof-addr:${addrHash}`}, 0))`;
      }
      if (claim.ipHash) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-proof-ip:${claim.ipHash}`}, 0))`;
      }

      const submission = claim.submissionId
        ? (
            await tx.$queryRaw<
              { id: string; formId: string; formVersionId: string; data: Prisma.JsonValue }[]
            >`
              SELECT id, form_id AS "formId", form_version_id AS "formVersionId", data
              FROM form_submissions
              WHERE publication_id = ${claim.publicationId}::uuid AND id = ${claim.submissionId}::uuid
              FOR KEY SHARE`
          )[0] ?? null
        : null;

      const subscriber = claim.subscriberId
        ? (
            await tx.$queryRaw<
              { id: string; email: string; status: string; consentEpoch: number }[]
            >`
              SELECT id, email, status::text AS status, automation_consent_epoch AS "consentEpoch"
              FROM subscribers
              WHERE publication_id = ${claim.publicationId}::uuid AND id = ${claim.subscriberId}::uuid
              FOR KEY SHARE`
          )[0] ?? null
        : null;

      const [locked] = await tx.$queryRaw<
        {
          id: string;
          submissionId: string | null;
          emailHash: Uint8Array | null;
          subscriberId: string | null;
          consentEpoch: number | null;
        }[]
      >`
        SELECT id, submission_id AS "submissionId", email_hash AS "emailHash",
               subscriber_id AS "subscriberId", consent_epoch AS "consentEpoch"
        FROM automation_form_events
        WHERE id = ${claim.id}::uuid
          AND status = 'PENDING'::"AutomationFormEventStatus"
          AND attempts = ${claim.attempts}
        FOR UPDATE`;
      if (!locked) return;

      // Read injected clock AFTER final locks.
      const now = clock();
      const hourAgo = new Date(now.getTime() - HOUR);
      const dayAgo = new Date(now.getTime() - DAY);

      const finishEvent = (status: 'PROCESSED' | 'EXPIRED') =>
        tx.automationFormEvent.update({
          where: { id: claim.id },
          data: {
            status,
            processedAt: now,
            subscriberId: null,
            consentEpoch: null,
            emailHash: null,
            submissionId: null,
          },
        });

      // Expire events older than 1 hour from submission (never burst stale submissions after a pause).
      if (claim.submittedAt.getTime() + FORM_NOTICE_MAX_AGE_MS <= now.getTime()) {
        await finishEvent('EXPIRED');
        return;
      }

      if (!isFormConfirmationReady(this.config)) return;

      // Charge BOTH publication intake and IP allowances for EVERY opted-in event before looking
      // at reader membership, in a hash-only ledger that survives submission or reader deletion.
      const pubCount = await tx.automationFormThrottleEvent.count({
        where: { kind: 'PUB_NOTICE', keyHash: claim.publicationId, createdAt: { gt: hourAgo } },
      });
      const ipCount = claim.ipHash
        ? await tx.automationFormThrottleEvent.count({
            where: { kind: 'IP_EVENT', keyHash: claim.ipHash, createdAt: { gt: hourAgo } },
          })
        : 0;

      const intakeEntries: Prisma.AutomationFormThrottleEventCreateManyInput[] = [
        {
          kind: 'PUB_NOTICE',
          publicationId: claim.publicationId,
          keyHash: claim.publicationId,
          createdAt: now,
        },
      ];
      if (claim.ipHash) {
        intakeEntries.push({
          kind: 'IP_EVENT',
          publicationId: claim.publicationId,
          keyHash: claim.ipHash,
          createdAt: now,
        });
      }
      await tx.automationFormThrottleEvent.createMany({ data: intakeEntries });

      if (
        pubCount >= MAX_FORM_PROOFS_PER_PUBLICATION_HOUR ||
        (claim.ipHash && ipCount >= MAX_FORM_PROOFS_PER_IP_HOUR)
      ) {
        await finishEvent('PROCESSED');
        return;
      }

      // If submission or reader was deleted (trigger cleared fields), end cleanly without a proof.
      if (!locked.submissionId || !locked.emailHash || !submission) {
        await finishEvent('PROCESSED');
        return;
      }
      const emailHashBuf = Buffer.from(locked.emailHash);
      const emailHashHex = emailHashBuf.toString('hex');

      // Recheck form (must be live AND have a non-null pageId) and formVersion.
      const form = await tx.form.findFirst({
        where: { id: claim.formId, publicationId: claim.publicationId, publication: { deletedAt: null } },
        select: {
          id: true,
          isLive: true,
          pageId: true,
          currentVersion: { select: { id: true, definition: true } },
        },
      });
      const formVersion = await tx.formVersion.findFirst({
        where: { id: claim.formVersionId, formId: claim.formId },
        select: { id: true, definition: true },
      });
      if (
        !form ||
        !form.isLive ||
        !form.pageId ||
        !form.currentVersion ||
        !formVersion ||
        submission.formId !== claim.formId ||
        submission.formVersionId !== claim.formVersionId
      ) {
        await finishEvent('PROCESSED');
        return;
      }

      const eventDef = formVersion.definition as unknown as FormDefinition;
      const liveDef = form.currentVersion.definition as unknown as FormDefinition;
      if (liveDef.subscriberOnboarding || eventDef.subscriberOnboarding) {
        await finishEvent('PROCESSED');
        return;
      }

      // Recheck subscriber captured at submission time: must have been ACTIVE & unsuppressed at
      // submission, and still ACTIVE with equal consent epoch, matching email hash and unsuppressed.
      if (
        !locked.subscriberId ||
        locked.consentEpoch === null ||
        !subscriber ||
        subscriber.status !== 'ACTIVE' ||
        subscriber.consentEpoch !== locked.consentEpoch ||
        !globalEmailHash(subscriber.email).equals(emailHashBuf)
      ) {
        await finishEvent('PROCESSED');
        return;
      }
      const blocked = await tx.$queryRaw<{ reason: string }[]>(
        lookupDoNotSendQuery(claim.publicationId, subscriber.email),
      );
      if (blocked.length > 0) {
        await finishEvent('PROCESSED');
        return;
      }

      // Recheck every bound automation + generation target.
      const rawTargets = parseEventTargets(claim.targets);
      if (!rawTargets.length) {
        await finishEvent('PROCESSED');
        return;
      }
      const genIds = [...new Set(rawTargets.map((t) => t.generationId))];
      const gens = await tx.automationActivationGeneration.findMany({
        where: {
          publicationId: claim.publicationId,
          id: { in: genIds },
          triggerType: 'FORM_SUBMITTED',
          triggerResourceId: claim.formId,
          OR: [{ closedAt: null }, { acceptsPinnedAdmissions: true }],
          canceled: false,
          pendingCancelUntil: null,
          automation: { deletedAt: null, state: 'ON' },
        },
        select: {
          id: true,
          automationId: true,
          versionId: true,
          generation: true,
          acceptsPinnedAdmissions: true,
          automation: { select: { liveVersionId: true } },
          version: { select: { graph: true } },
        },
      });
      const genById = new Map(gens.map((g) => [g.id, g]));

      const validTargets: FormEventTarget[] = [];
      const seenAutos = new Set<string>();
      for (const target of rawTargets) {
        if (seenAutos.has(target.automationId)) continue;
        const gen = genById.get(target.generationId);
        if (
          !gen ||
          gen.automationId !== target.automationId ||
          gen.versionId !== target.versionId ||
          (!gen.acceptsPinnedAdmissions && gen.automation.liveVersionId !== target.versionId)
        ) {
          continue;
        }
        const binding = formTriggerBinding(gen.version.graph);
        if (
          !binding ||
          binding.formId !== claim.formId.toLowerCase() ||
          binding.emailFieldId !== target.emailFieldId ||
          binding.consentFieldId !== target.consentFieldId
        ) {
          continue;
        }
        if (!boundFieldsEqual(eventDef, liveDef, target.emailFieldId, target.consentFieldId)) {
          continue;
        }
        const submitted = extractVerifiedSubmissionInput(
          eventDef,
          submission.data as Record<string, unknown>,
          target.emailFieldId,
          target.consentFieldId,
        );
        if (!submitted || submitted.email !== subscriber.email.toLowerCase()) continue;
        seenAutos.add(target.automationId);
        validTargets.push(target);
      }

      if (!validTargets.length) {
        await finishEvent('PROCESSED');
        return;
      }

      // Dedupe by (submissionId, emailHash): one proof & one notice per submission and address.
      const existingProof = await tx.automationFormProof.findUnique({
        where: {
          submissionId_emailHash: { submissionId: locked.submissionId, emailHash: emailHashBuf },
        },
        select: { id: true },
      });
      if (existingProof) {
        await finishEvent('PROCESSED');
        return;
      }

      // Check address allowance from persistent throttle rows (survives deletion).
      const addrCount = await tx.automationFormThrottleEvent.count({
        where: { kind: 'ADDR_NOTICE', keyHash: emailHashHex, createdAt: { gt: dayAgo } },
      });
      if (addrCount >= MAX_FORM_PROOFS_PER_ADDRESS_DAY) {
        await finishEvent('PROCESSED');
        return;
      }

      const proof = await tx.automationFormProof.create({
        data: {
          publicationId: claim.publicationId,
          formId: claim.formId,
          formVersionId: claim.formVersionId,
          submissionId: locked.submissionId,
          subscriberId: subscriber.id,
          consentEpoch: locked.consentEpoch,
          emailHash: emailHashBuf,
          ipHash: claim.ipHash,
          submittedAt: claim.submittedAt,
          purpose: FORM_PROOF_PURPOSE,
          status: 'QUEUED',
          nextAttemptAt: now,
          createdAt: now,
        },
        select: { id: true },
      });

      await tx.automationFormProofTarget.createMany({
        data: validTargets.map((target) => ({
          publicationId: claim.publicationId,
          proofId: proof.id,
          automationId: target.automationId,
          versionId: target.versionId,
          generationId: target.generationId,
          generation: target.generation,
          emailFieldId: target.emailFieldId,
          consentFieldId: target.consentFieldId,
        })),
        skipDuplicates: true,
      });

      await tx.automationFormThrottleEvent.createMany({
        data: [
          {
            kind: 'ADDR_NOTICE',
            publicationId: claim.publicationId,
            keyHash: emailHashHex,
            proofId: proof.id,
            createdAt: now,
          },
        ],
        skipDuplicates: true,
      });

      await finishEvent('PROCESSED');
    });
  }

  /** Claims and dispatches at most one due QUEUED verification notice. */
  async dispatchNext(at?: Date): Promise<number> {
    const clock = at ? () => at : this.clock;
    const startNow = clock();
    await this.closeInterrupted(startNow);
    const maxAgeCutoff = new Date(startNow.getTime() - FORM_NOTICE_MAX_AGE_MS);
    await this.prisma.automationFormProof.updateMany({
      where: { status: 'QUEUED', submittedAt: { lte: maxAgeCutoff } },
      data: {
        status: 'INVALIDATED',
        tokenHash: null,
        invalidatedAt: startNow,
        invalidatedReason: 'expired_before_dispatch',
        updatedAt: startNow,
      },
    });

    if (
      !isFormConfirmationReady(this.config) ||
      !this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true }) ||
      this.mail.mode === 'off'
    ) {
      return 0;
    }

    const [claim] = await this.prisma.$queryRaw<ProofClaim[]>`
      UPDATE automation_form_proofs
      SET attempts = attempts + 1,
          next_attempt_at = ${new Date(startNow.getTime() + CLAIM_MS)},
          updated_at = ${startNow}
      WHERE id = (
        SELECT id FROM automation_form_proofs
        WHERE status = 'QUEUED'::"AutomationFormProofStatus"
          AND next_attempt_at <= ${startNow}
        ORDER BY next_attempt_at, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, publication_id AS "publicationId", subscriber_id AS "subscriberId",
        email_hash AS "emailHash", submitted_at AS "submittedAt", attempts`;
    if (!claim) return 0;
    await this.processNotice(claim, clock);
    return 1;
  }

  /** Any notice whose process died after handoff may have been sent, so it is never resent. */
  async closeInterrupted(now = this.clock()): Promise<number> {
    const { count } = await this.prisma.automationFormProof.updateMany({
      where: { status: 'SENDING', nextAttemptAt: { lte: now } },
      data: {
        status: 'FAILED',
        tokenHash: null,
        error: 'Interrupted while sending. Not sent again, to avoid a second email.',
        updatedAt: now,
      },
    });
    if (count) this.logger.warn(`${count} form verification notices were interrupted`);
    return count;
  }

  private async processNotice(claim: ProofClaim, clock: () => Date) {
    // Pace outside any database lock.
    await this.pacer.turn();

    const prepared = await this.gate(claim, clock);
    if (!prepared) return;

    const { subject, text } = renderFormVerificationEmail({
      publicationName: prepared.publicationName,
      confirmationBaseUrl: prepared.confirmationBaseUrl,
      token: prepared.token,
    });

    let messageId: string | null;
    try {
      const sent = await this.mailer.send({
        from: {
          name: 'Publinn',
          address: `no-reply@${this.mail.platformDomain}`,
        },
        to: prepared.email,
        subject,
        text,
        retry: false,
        idempotencyKey: `${FORM_PROOF_TAG}=${claim.id}`,
      });
      // Our own id would never match an event from SES. Without one, events match by the tag.
      messageId = sent.providerMessageId ?? (this.mail.mode === 'ses' ? null : sent.messageId);
    } catch (err) {
      const settledNow = clock();
      // Strict send-error classification: SES 5xx, timeouts and unclassified exceptions are
      // `unknown` and are NEVER resent. `failure.error` never contains emails or tokens.
      const failure = sendFailure(err);
      this.logger.warn(`Form verification notice ${claim.id} failed (${failure.kind})`);

      if (failure.kind !== 'unknown') {
        await this.prisma.automationFormThrottleEvent.deleteMany({
          where: { kind: 'ADDR_SENT', proofId: claim.id },
        });
      }

      if (failure.kind === 'retry') {
        await this.retryOrFail(claim, failure.error, settledNow);
      } else {
        await this.finish(claim, settledNow, {
          status: 'FAILED',
          tokenHash: null,
          error: failure.error,
        });
      }
      return;
    }

    const sentNow = clock();
    await this.finish(claim, sentNow, {
      status: 'SENT',
      sentAt: sentNow,
      messageId,
      error: null,
    });
  }

  /**
   * Final gate in canonical lock order (registry shared -> address lock -> subscriber -> proof):
   * reads the injected clock AFTER acquiring the final locks and again right before handoff,
   * rechecks 1h freshness, switches, live non-orphan form, valid targets, subscriber status,
   * consent epoch, suppression, and the 24h address send allowance, then generates a fresh random
   * token and transitions QUEUED -> SENDING.
   */
  private gate(claim: ProofClaim, clock: () => Date): Promise<PreparedSend | null> {
    const emailHashHex = Buffer.from(claim.emailHash).toString('hex');

    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryShared(tx, claim.publicationId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-proof-addr:${emailHashHex}`}, 0))`;

      const [subscriber] = await tx.$queryRaw<
        { id: string; email: string; status: string; consentEpoch: number }[]
      >`
        SELECT id, email, status::text AS status, automation_consent_epoch AS "consentEpoch"
        FROM subscribers
        WHERE publication_id = ${claim.publicationId}::uuid AND id = ${claim.subscriberId}::uuid
        FOR NO KEY UPDATE`;

      await tx.$queryRaw`
        SELECT id FROM automation_form_proofs
        WHERE publication_id = ${claim.publicationId}::uuid AND id = ${claim.id}::uuid
        FOR UPDATE`;

      // Read clock after acquiring the final locks.
      const now = clock();
      const dayAgo = new Date(now.getTime() - DAY);

      const proof = await tx.automationFormProof.findFirst({
        where: {
          id: claim.id,
          publicationId: claim.publicationId,
          status: 'QUEUED',
          attempts: claim.attempts,
        },
        select: {
          id: true,
          publicationId: true,
          formId: true,
          formVersionId: true,
          consentEpoch: true,
          submittedAt: true,
          purpose: true,
          publication: { select: { name: true, deletedAt: true } },
          form: {
            select: {
              isLive: true,
              pageId: true,
              currentVersion: { select: { id: true, definition: true } },
            },
          },
          formVersion: { select: { definition: true } },
          targets: {
            where: { invalidatedAt: null },
            select: {
              id: true,
              automationId: true,
              versionId: true,
              generationId: true,
              emailFieldId: true,
              consentFieldId: true,
              automation: { select: { state: true, deletedAt: true, liveVersionId: true } },
              version: { select: { graph: true } },
              generationRef: {
                select: {
                  closedAt: true,
                  acceptsPinnedAdmissions: true,
                  canceled: true,
                  pendingCancelUntil: true,
                  triggerType: true,
                  triggerResourceId: true,
                  versionId: true,
                },
              },
            },
          },
        },
      });
      if (!proof) return null;

      if (proof.submittedAt.getTime() + FORM_NOTICE_MAX_AGE_MS <= now.getTime()) {
        await this.invalidateProof(tx, proof.id, 'expired_before_dispatch', now);
        return null;
      }

      const confirmationBaseUrl = this.config.get('AUTOMATIONS_FORM_CONFIRMATION_URL', { infer: true });
      if (
        !isFormConfirmationReady(this.config) ||
        !confirmationBaseUrl ||
        !this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true }) ||
        this.mail.mode === 'off'
      ) {
        await tx.automationFormProof.update({
          where: { id: proof.id },
          data: {
            attempts: Math.max(0, claim.attempts - 1),
            nextAttemptAt: now,
            updatedAt: now,
          },
        });
        return null;
      }

      if (claim.attempts > MAX_ATTEMPTS) {
        await tx.automationFormProof.update({
          where: { id: proof.id },
          data: {
            status: 'FAILED',
            tokenHash: null,
            error: 'Gave up after the server stopped several times.',
            updatedAt: now,
          },
        });
        return null;
      }

      const proofReason = await this.validateProofAndTargets(tx, proof, subscriber ?? null, now);
      if (proofReason) {
        await this.invalidateProof(tx, proof.id, proofReason, now);
        return null;
      }

      const addrSentCount = await tx.automationFormThrottleEvent.count({
        where: { kind: 'ADDR_SENT', keyHash: emailHashHex, createdAt: { gt: dayAgo } },
      });
      if (addrSentCount >= MAX_FORM_PROOFS_PER_ADDRESS_DAY) {
        await this.invalidateProof(tx, proof.id, 'throttled_address', now);
        return null;
      }

      // Read clock again right before committing QUEUED -> SENDING for handoff.
      const handoffNow = clock();
      if (proof.submittedAt.getTime() + FORM_NOTICE_MAX_AGE_MS <= handoffNow.getTime()) {
        await this.invalidateProof(tx, proof.id, 'expired_before_dispatch', handoffNow);
        return null;
      }

      const token = randomToken();
      const tokenHash = hashProofToken(token);
      await tx.automationFormProof.update({
        where: { id: proof.id },
        data: {
          status: 'SENDING',
          tokenHash,
          claimedAt: handoffNow,
          expiresAt: new Date(handoffNow.getTime() + FORM_PROOF_TTL_MS),
          nextAttemptAt: new Date(handoffNow.getTime() + CLAIM_MS),
          updatedAt: handoffNow,
        },
      });
      await tx.automationFormThrottleEvent.createMany({
        data: [
          {
            kind: 'ADDR_SENT',
            publicationId: proof.publicationId,
            keyHash: emailHashHex,
            proofId: proof.id,
            createdAt: handoffNow,
          },
        ],
        skipDuplicates: true,
      });

      return {
        email: subscriber!.email,
        publicationName: proof.publication.name,
        token,
        confirmationBaseUrl,
      };
    });
  }

  private async invalidateProof(tx: Tx, proofId: string, reason: string, now: Date) {
    await tx.automationFormProof.update({
      where: { id: proofId },
      data: {
        status: 'INVALIDATED',
        tokenHash: null,
        invalidatedAt: now,
        invalidatedReason: reason,
        updatedAt: now,
      },
    });
    await tx.automationFormProofTarget.updateMany({
      where: { proofId, invalidatedAt: null },
      data: { invalidatedAt: now, invalidatedReason: reason },
    });
  }

  private async validateProofAndTargets(
    tx: Tx,
    proof: {
      publicationId: string;
      formId: string;
      consentEpoch: number;
      purpose: string;
      publication: { deletedAt: Date | null };
      form: { isLive: boolean; pageId: string | null; currentVersion: { id: string; definition: Prisma.JsonValue } | null };
      formVersion: { definition: Prisma.JsonValue };
      targets: {
        id: string;
        versionId: string;
        emailFieldId: string;
        consentFieldId: string;
        automation: { state: string; deletedAt: Date | null; liveVersionId: string | null };
        version: { graph: Prisma.JsonValue };
        generationRef: {
          closedAt: Date | null;
          acceptsPinnedAdmissions: boolean;
          canceled: boolean;
          pendingCancelUntil: Date | null;
          triggerType: string;
          triggerResourceId: string | null;
          versionId: string;
        };
      }[];
    },
    subscriber: { id: string; email: string; status: string; consentEpoch: number } | null,
    now: Date,
  ): Promise<string | null> {
    if (proof.purpose !== FORM_PROOF_PURPOSE) return 'invalid_purpose';
    if (proof.publication.deletedAt) return 'publication_deleted';
    if (!proof.form.isLive || !proof.form.currentVersion) return 'form_removed';
    if (!proof.form.pageId) return 'form_page_deleted';
    if (!subscriber) return 'subscriber_deleted';
    if (subscriber.status !== 'ACTIVE') return subscriber.status.toLowerCase();
    if (subscriber.consentEpoch !== proof.consentEpoch) return 'consent_changed';
    const blocked = await tx.$queryRaw<{ reason: string }[]>(
      lookupDoNotSendQuery(proof.publicationId, subscriber.email),
    );
    if (blocked.length > 0) return 'do_not_send';

    const proofDef = proof.formVersion.definition as unknown as FormDefinition;
    const liveDef = proof.form.currentVersion.definition as unknown as FormDefinition;

    let validCount = 0;
    let lastReason = 'generation_closed';
    for (const target of proof.targets) {
      let reason: string | null = null;
      if (target.automation.deletedAt) reason = 'automation_deleted';
      else if (target.generationRef.canceled || target.generationRef.pendingCancelUntil !== null) reason = 'generation_canceled';
      else if (
        (target.generationRef.closedAt && !target.generationRef.acceptsPinnedAdmissions) ||
        target.automation.state !== 'ON' ||
        (!target.generationRef.acceptsPinnedAdmissions && target.automation.liveVersionId !== target.versionId) ||
        target.generationRef.versionId !== target.versionId
      ) {
        reason = 'generation_closed';
      } else {
        const binding = formTriggerBinding(target.version.graph);
        if (
          !binding ||
          target.generationRef.triggerType !== 'FORM_SUBMITTED' ||
          target.generationRef.triggerResourceId !== proof.formId ||
          binding.formId !== proof.formId.toLowerCase()
        ) {
          reason = 'form_changed';
        } else if (!boundFieldsEqual(proofDef, liveDef, target.emailFieldId, target.consentFieldId)) {
          reason = 'form_fields_changed';
        }
      }

      if (reason) {
        lastReason = reason;
        await tx.automationFormProofTarget.update({
          where: { id: target.id },
          data: { invalidatedAt: now, invalidatedReason: reason },
        });
      } else {
        validCount += 1;
      }
    }

    return validCount > 0 ? null : lastReason;
  }

  private async retryOrFail(claim: ProofClaim, error: string, now: Date) {
    const delay = RETRY_DELAYS[claim.attempts - 1];
    const nextAt = delay !== undefined ? new Date(now.getTime() + delay) : null;
    if (!nextAt || nextAt.getTime() >= claim.submittedAt.getTime() + FORM_NOTICE_MAX_AGE_MS) {
      await this.finish(claim, now, {
        status: 'FAILED',
        tokenHash: null,
        expiresAt: null,
        error,
      });
      return;
    }
    await this.finish(claim, now, {
      status: 'QUEUED',
      tokenHash: null,
      expiresAt: null,
      nextAttemptAt: nextAt,
      error,
    });
  }

  private async finish(
    claim: ProofClaim,
    now: Date,
    data: Prisma.AutomationFormProofUpdateManyMutationInput,
  ) {
    await this.prisma.automationFormProof.updateMany({
      where: {
        id: claim.id,
        attempts: claim.attempts,
        status: { in: ['QUEUED', 'SENDING'] },
      },
      data: { ...data, updatedAt: now },
    });
  }
}
