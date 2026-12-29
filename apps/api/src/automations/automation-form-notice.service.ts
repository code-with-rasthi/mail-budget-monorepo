import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { Interval } from '@nestjs/schedule';
import { randomToken } from '../auth/token.service.js';
import type { Env } from '../config/env.js';
import { EmailConfig } from '../email/email.config.js';
import { SendPacer } from '../email/send-pacer.js';
import { certainlyNotSent } from '../email/subscriber-mailer.js';
import { safeName } from '../forms/form-receivers.service.js';
import type { FormDefinition } from '../forms/form-rules.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import {
  boundFieldsEqual,
  FORM_PROOF_PURPOSE,
  FORM_PROOF_TTL_MS,
  hashProofToken,
  isFormConfirmationReady,
  reconcileUnavailableForms,
} from './automation-form-trigger.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const CLAIM_MS = 2 * MINUTE;
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const MAX_ATTEMPTS = RETRY_DELAYS.length + 1;
const RECONCILE_INTERVAL_MS = MINUTE;

type Claim = { id: string; publicationId: string; subscriberId: string; attempts: number };

type PreparedSend = {
  id: string;
  attempts: number;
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

function formTriggerFields(graph: Prisma.JsonValue) {
  const parsed = graph as unknown as WorkflowGraph | null;
  if (!parsed || parsed.trigger?.type !== 'FORM_SUBMITTED') return null;
  const { formId, emailFieldId, consentFieldId } = parsed.trigger;
  if (!formId || !emailFieldId || !consentFieldId) return null;
  return { formId: formId.toLowerCase(), emailFieldId, consentFieldId };
}

/**
 * Sends form verification notices using the shared mail transport, pacer and durable claim
 * pattern. Respects AUTOMATIONS_DISPATCH_ENABLED and AUTOMATIONS_FORM_CONFIRMATION_ENABLED.
 * Also runs periodic form-unavailability reconciliation.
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
        // keep going while verification notices are due
      }
    } catch (err) {
      this.logger.error(`Form verification worker: ${err instanceof Error ? err.name : 'unknown error'}`);
    }
  }

  /** Periodic reconciliation hook (also callable directly by tests with injected time). */
  reconcileForms(now = this.clock()): Promise<number> {
    return reconcileUnavailableForms(this.prisma, now);
  }

  /**
   * Closes interrupted SENDING rows, then claims and processes at most one due verification notice.
   * Returns 1 if a notice was claimed and processed, 0 otherwise.
   */
  async runPass(now = this.clock()): Promise<number> {
    await this.closeInterrupted(now);
    if (
      !isFormConfirmationReady(this.config) ||
      !this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true }) ||
      this.mail.mode === 'off'
    ) {
      return 0;
    }

    const [claim] = await this.prisma.$queryRaw<Claim[]>`
      UPDATE automation_form_proofs
      SET attempts = attempts + 1,
          next_attempt_at = ${new Date(now.getTime() + CLAIM_MS)},
          updated_at = ${now}
      WHERE id = (
        SELECT id FROM automation_form_proofs
        WHERE status = 'QUEUED'::"AutomationFormProofStatus"
          AND next_attempt_at <= ${now}
        ORDER BY next_attempt_at, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, publication_id AS "publicationId", subscriber_id AS "subscriberId", attempts`;
    if (!claim) return 0;
    await this.process(claim, now);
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

  private async process(claim: Claim, now: Date) {
    // Pace outside any database lock.
    await this.pacer.turn();

    const prepared = await this.gate(claim, now);
    if (!prepared) return;

    const { subject, text } = renderFormVerificationEmail({
      publicationName: prepared.publicationName,
      confirmationBaseUrl: prepared.confirmationBaseUrl,
      token: prepared.token,
    });

    let messageId: string;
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
      });
      messageId = sent.providerMessageId ?? sent.messageId;
    } catch (err) {
      // Never log err.message, recipient addresses or tokens.
      const errorKind = err instanceof Error ? err.name : 'unknown error';
      this.logger.warn(`Form verification notice ${claim.id} failed (${errorKind})`);
      if (certainlyNotSent(err)) {
        await this.retryOrFail(claim, errorKind, now);
      } else {
        await this.finish(claim, now, {
          status: 'FAILED',
          tokenHash: null,
          error: 'Unclear mail provider response. Not sent again.',
        });
      }
      return;
    }

    await this.finish(claim, now, {
      status: 'SENT',
      sentAt: now,
      messageId,
      error: null,
    });
  }

  /**
   * Final gate in canonical lock order (registry shared -> subscriber -> proof):
   * rechecks switches, live form/binding, open generation, subscriber status, consent epoch
   * and do-not-send, generates a fresh random token and transitions QUEUED -> SENDING.
   */
  private gate(claim: Claim, now: Date): Promise<PreparedSend | null> {
    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryShared(tx, claim.publicationId);

      // Canonical order: subscribers (#10) before automation_form_proofs (#15).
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
          automationId: true,
          versionId: true,
          generationId: true,
          formId: true,
          formVersionId: true,
          consentEpoch: true,
          purpose: true,
          publication: { select: { name: true, deletedAt: true } },
          automation: { select: { state: true, deletedAt: true, liveVersionId: true } },
          version: { select: { graph: true } },
          generationRef: {
            select: {
              closedAt: true,
              canceled: true,
              triggerType: true,
              triggerResourceId: true,
              versionId: true,
            },
          },
          form: {
            select: {
              isLive: true,
              currentVersion: { select: { id: true, definition: true } },
            },
          },
          formVersion: { select: { definition: true } },
        },
      });
      if (!proof) return null;

      // If switches turned off while waiting on pacer, put the row back cleanly without burning attempts.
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

      const invalidReason = await this.invalidReason(tx, proof, subscriber ?? null);
      if (invalidReason) {
        await tx.automationFormProof.update({
          where: { id: proof.id },
          data: {
            status: 'INVALIDATED',
            tokenHash: null,
            invalidatedAt: now,
            invalidatedReason: invalidReason,
            updatedAt: now,
          },
        });
        return null;
      }

      const token = randomToken();
      const tokenHash = hashProofToken(token);
      await tx.automationFormProof.update({
        where: { id: proof.id },
        data: {
          status: 'SENDING',
          tokenHash,
          claimedAt: now,
          expiresAt: new Date(now.getTime() + FORM_PROOF_TTL_MS),
          nextAttemptAt: new Date(now.getTime() + CLAIM_MS),
          updatedAt: now,
        },
      });

      return {
        id: proof.id,
        attempts: claim.attempts,
        email: subscriber!.email,
        publicationName: proof.publication.name,
        token,
        confirmationBaseUrl,
      };
    });
  }

  private async invalidReason(
    tx: Tx,
    proof: {
      publicationId: string;
      versionId: string;
      formId: string;
      consentEpoch: number;
      purpose: string;
      publication: { deletedAt: Date | null };
      automation: { state: string; deletedAt: Date | null; liveVersionId: string | null };
      version: { graph: Prisma.JsonValue };
      generationRef: {
        closedAt: Date | null;
        canceled: boolean;
        triggerType: string;
        triggerResourceId: string | null;
        versionId: string;
      };
      form: { isLive: boolean; currentVersion: { id: string; definition: Prisma.JsonValue } | null };
      formVersion: { definition: Prisma.JsonValue };
    },
    subscriber: { id: string; email: string; status: string; consentEpoch: number } | null,
  ): Promise<string | null> {
    if (proof.purpose !== FORM_PROOF_PURPOSE) return 'invalid_purpose';
    if (proof.publication.deletedAt) return 'publication_deleted';
    if (proof.automation.deletedAt) return 'automation_deleted';
    if (proof.generationRef.canceled) return 'generation_canceled';
    if (
      proof.generationRef.closedAt ||
      proof.automation.state !== 'ON' ||
      proof.automation.liveVersionId !== proof.versionId ||
      proof.generationRef.versionId !== proof.versionId
    ) {
      return 'generation_closed';
    }
    const fields = formTriggerFields(proof.version.graph);
    if (
      !fields ||
      proof.generationRef.triggerType !== 'FORM_SUBMITTED' ||
      proof.generationRef.triggerResourceId !== proof.formId ||
      fields.formId !== proof.formId.toLowerCase()
    ) {
      return 'form_changed';
    }
    if (!proof.form.isLive || !proof.form.currentVersion) return 'form_removed';
    if (
      !boundFieldsEqual(
        proof.formVersion.definition as unknown as FormDefinition,
        proof.form.currentVersion.definition as unknown as FormDefinition,
        fields.emailFieldId,
        fields.consentFieldId,
      )
    ) {
      return 'form_fields_changed';
    }
    if (!subscriber) return 'subscriber_deleted';
    if (subscriber.status !== 'ACTIVE') return subscriber.status.toLowerCase();
    if (subscriber.consentEpoch !== proof.consentEpoch) return 'consent_changed';
    const blocked = await tx.$queryRaw<{ reason: string }[]>(
      lookupDoNotSendQuery(proof.publicationId, subscriber.email),
    );
    if (blocked.length > 0) return 'do_not_send';
    return null;
  }

  private async retryOrFail(claim: Claim, errorKind: string, now: Date) {
    const delay = RETRY_DELAYS[claim.attempts - 1];
    if (delay === undefined) {
      await this.finish(claim, now, {
        status: 'FAILED',
        tokenHash: null,
        expiresAt: null,
        error: `Delivery failed (${errorKind}).`,
      });
      return;
    }
    await this.finish(claim, now, {
      status: 'QUEUED',
      tokenHash: null,
      expiresAt: null,
      nextAttemptAt: new Date(now.getTime() + delay),
      error: `Temporary mail failure (${errorKind}).`,
    });
  }

  private async finish(
    claim: Claim,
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
