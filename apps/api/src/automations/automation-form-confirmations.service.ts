import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { FormDefinition } from '../forms/form-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import {
  boundFieldsEqual,
  extractVerifiedSubmissionInput,
  FORM_PROOF_PURPOSE,
  formTriggerBinding,
  hashProofToken,
  isFormConfirmationReady,
} from './automation-form-trigger.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';

export const invalidConfirmation = () =>
  apiError(
    400,
    'confirmation_invalid',
    'This confirmation link is invalid or has expired.',
  );

/**
 * Validates and consumes a single-use form verification proof, creating a unique FORM_SUBMITTED
 * AutomationSignal for every target that is still valid in one transaction. Every invalid case
 * (including zero valid targets) produces the same generic response with no PII or tokens.
 */
@Injectable()
export class AutomationFormConfirmationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  async confirm(token: string, at?: Date): Promise<{ confirmed: true }> {
    if (!isFormConfirmationReady(this.config)) throw invalidConfirmation();

    const clock = at ? () => at : this.clock;
    const tokenHash = hashProofToken(token);
    const lookup = await this.prisma.automationFormProof.findUnique({
      where: { tokenHash },
      select: { id: true, publicationId: true, subscriberId: true },
    });
    if (!lookup) throw invalidConfirmation();

    const outcome = await this.prisma.$transaction(async (tx) => {
      // Canonical lock order: registry shared (#1) -> subscriber (#10) -> proof (#15).
      await lockAutomationRegistryShared(tx, lookup.publicationId);

      const [subscriber] = await tx.$queryRaw<
        { id: string; email: string; status: string; consentEpoch: number }[]
      >`
        SELECT id, email, status::text AS status, automation_consent_epoch AS "consentEpoch"
        FROM subscribers
        WHERE publication_id = ${lookup.publicationId}::uuid AND id = ${lookup.subscriberId}::uuid
        FOR NO KEY UPDATE`;

      await tx.$queryRaw`
        SELECT id FROM automation_form_proofs
        WHERE publication_id = ${lookup.publicationId}::uuid AND id = ${lookup.id}::uuid
        FOR UPDATE`;

      // Read clock after final locks so expiry checks see the exact post-lock instant.
      const now = clock();

      const proof = await tx.automationFormProof.findFirst({
        where: { id: lookup.id, publicationId: lookup.publicationId },
        select: {
          id: true,
          publicationId: true,
          formId: true,
          formVersionId: true,
          submissionId: true,
          subscriberId: true,
          consentEpoch: true,
          purpose: true,
          status: true,
          tokenHash: true,
          expiresAt: true,
          publication: { select: { deletedAt: true } },
          form: {
            select: {
              isLive: true,
              pageId: true,
              currentVersion: { select: { id: true, definition: true } },
            },
          },
          formVersion: { select: { definition: true } },
          submission: { select: { formId: true, formVersionId: true, data: true, createdAt: true } },
          targets: {
            where: { invalidatedAt: null },
            orderBy: [{ automationId: 'asc' }],
            select: {
              id: true,
              automationId: true,
              versionId: true,
              generationId: true,
              generation: true,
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
      if (!proof || proof.status !== 'SENT' || proof.tokenHash !== tokenHash) {
        return { confirmed: false as const };
      }

      const invalidateAll = async (reason: string) => {
        await tx.automationFormProof.updateMany({
          where: { id: proof.id, status: 'SENT', tokenHash },
          data: {
            status: 'INVALIDATED',
            tokenHash: null,
            invalidatedAt: now,
            invalidatedReason: reason,
            updatedAt: now,
          },
        });
        await tx.automationFormProofTarget.updateMany({
          where: { proofId: proof.id, invalidatedAt: null },
          data: { invalidatedAt: now, invalidatedReason: reason },
        });
        return { confirmed: false as const };
      };

      if (proof.purpose !== FORM_PROOF_PURPOSE) return invalidateAll('invalid_purpose');
      if (!proof.expiresAt || proof.expiresAt <= now) return invalidateAll('expired');
      if (proof.publication.deletedAt) return invalidateAll('publication_deleted');
      if (!proof.form.isLive || !proof.form.currentVersion) return invalidateAll('form_removed');
      if (!proof.form.pageId) return invalidateAll('form_page_deleted');
      if (
        proof.submission.formId !== proof.formId ||
        proof.submission.formVersionId !== proof.formVersionId
      ) {
        return invalidateAll('submission_mismatch');
      }
      if (!subscriber) return invalidateAll('subscriber_deleted');
      if (subscriber.status !== 'ACTIVE') return invalidateAll(subscriber.status.toLowerCase());
      if (subscriber.consentEpoch !== proof.consentEpoch) return invalidateAll('consent_changed');

      const blocked = await tx.$queryRaw<{ reason: string }[]>(
        lookupDoNotSendQuery(proof.publicationId, subscriber.email),
      );
      if (blocked.length > 0) return invalidateAll('do_not_send');

      const proofDef = proof.formVersion.definition as unknown as FormDefinition;
      const liveDef = proof.form.currentVersion.definition as unknown as FormDefinition;
      const submissionValues = proof.submission.data as Record<string, unknown>;
      const subscriberEmail = subscriber.email.toLowerCase();

      const validTargets: typeof proof.targets = [];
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
          } else {
            const submitted = extractVerifiedSubmissionInput(
              proofDef,
              submissionValues,
              target.emailFieldId,
              target.consentFieldId,
            );
            if (!submitted || submitted.email !== subscriberEmail) {
              reason = 'submission_mismatch';
            }
          }
        }

        if (reason) {
          lastReason = reason;
          await tx.automationFormProofTarget.update({
            where: { id: target.id },
            data: { invalidatedAt: now, invalidatedReason: reason },
          });
        } else {
          validTargets.push(target);
        }
      }

      if (!validTargets.length) return invalidateAll(lastReason);

      // Consume the proof and write one unique FORM_SUBMITTED signal per valid target atomically.
      const { count } = await tx.automationFormProof.updateMany({
        where: { id: proof.id, status: 'SENT', tokenHash },
        data: {
          status: 'CONSUMED',
          tokenHash: null,
          consumedAt: now,
          updatedAt: now,
        },
      });
      if (count !== 1) return { confirmed: false as const };

      const createdSignals = await tx.automationSignal.createManyAndReturn({
        data: validTargets.map((target) => ({
          publicationId: proof.publicationId,
          automationId: target.automationId,
          versionId: target.versionId,
          generationId: target.generationId,
          generation: target.generation,
          sourceKind: 'FORM_SUBMITTED',
          eventKey: `form:${proof.submissionId}`,
          subscriberId: proof.subscriberId,
          consentEpoch: proof.consentEpoch,
          occurredAt: proof.submission.createdAt,
          availableAt: now,
          context: {
            formId: proof.formId,
            formVersionId: proof.formVersionId,
            submissionId: proof.submissionId,
          },
        })),
        skipDuplicates: true,
        select: { id: true, automationId: true },
      });
      const signalByAuto = new Map(createdSignals.map((s) => [s.automationId, s.id]));
      for (const target of validTargets) {
        const signalId = signalByAuto.get(target.automationId);
        if (signalId) {
          await tx.automationFormProofTarget.update({
            where: { id: target.id },
            data: { signalId },
          });
        }
      }

      return { confirmed: true as const };
    });

    if (!outcome.confirmed) throw invalidConfirmation();
    return { confirmed: true };
  }
}
