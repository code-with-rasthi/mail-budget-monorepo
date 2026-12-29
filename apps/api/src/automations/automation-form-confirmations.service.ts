import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { FormDefinition } from '../forms/form-rules.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import {
  boundFieldsEqual,
  extractVerifiedSubmissionInput,
  FORM_PROOF_PURPOSE,
  hashProofToken,
  isFormConfirmationReady,
} from './automation-form-trigger.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import type { WorkflowGraph } from './workflow.schemas.js';

const invalidConfirmation = () =>
  apiError(
    400,
    'confirmation_invalid',
    'This confirmation link is invalid or has expired.',
  );

function formTriggerFields(graph: Prisma.JsonValue) {
  const parsed = graph as unknown as WorkflowGraph | null;
  if (!parsed || parsed.trigger?.type !== 'FORM_SUBMITTED') return null;
  const { formId, emailFieldId, consentFieldId } = parsed.trigger;
  if (!formId || !emailFieldId || !consentFieldId) return null;
  return { formId: formId.toLowerCase(), emailFieldId, consentFieldId };
}

/**
 * Validates and consumes a single-use form verification proof, writing the unique
 * FORM_SUBMITTED AutomationSignal in the same transaction. Every invalid case produces
 * the same generic response without leaking tokens, addresses or reader details.
 */
@Injectable()
export class AutomationFormConfirmationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  async confirm(token: string, now = this.clock()): Promise<{ confirmed: true }> {
    if (!isFormConfirmationReady(this.config)) throw invalidConfirmation();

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

      const proof = await tx.automationFormProof.findFirst({
        where: { id: lookup.id, publicationId: lookup.publicationId },
        select: {
          id: true,
          publicationId: true,
          automationId: true,
          versionId: true,
          generationId: true,
          generation: true,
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
          submission: { select: { formId: true, formVersionId: true, data: true, createdAt: true } },
        },
      });
      if (!proof || proof.status !== 'SENT' || proof.tokenHash !== tokenHash) {
        return { confirmed: false as const };
      }

      const invalidate = async (reason: string) => {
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
        return { confirmed: false as const };
      };

      if (proof.purpose !== FORM_PROOF_PURPOSE) return invalidate('invalid_purpose');
      if (!proof.expiresAt || proof.expiresAt <= now) return invalidate('expired');
      if (proof.publication.deletedAt) return invalidate('publication_deleted');
      if (proof.automation.deletedAt) return invalidate('automation_deleted');
      if (proof.generationRef.canceled) return invalidate('generation_canceled');
      if (
        proof.generationRef.closedAt ||
        proof.automation.state !== 'ON' ||
        proof.automation.liveVersionId !== proof.versionId ||
        proof.generationRef.versionId !== proof.versionId
      ) {
        return invalidate('generation_closed');
      }

      const fields = formTriggerFields(proof.version.graph);
      if (
        !fields ||
        proof.generationRef.triggerType !== 'FORM_SUBMITTED' ||
        proof.generationRef.triggerResourceId !== proof.formId ||
        fields.formId !== proof.formId.toLowerCase()
      ) {
        return invalidate('form_changed');
      }

      if (!proof.form.isLive || !proof.form.currentVersion) return invalidate('form_removed');
      const proofDef = proof.formVersion.definition as unknown as FormDefinition;
      const liveDef = proof.form.currentVersion.definition as unknown as FormDefinition;
      if (!boundFieldsEqual(proofDef, liveDef, fields.emailFieldId, fields.consentFieldId)) {
        return invalidate('form_fields_changed');
      }

      if (
        proof.submission.formId !== proof.formId ||
        proof.submission.formVersionId !== proof.formVersionId
      ) {
        return invalidate('submission_mismatch');
      }

      if (!subscriber) return invalidate('subscriber_deleted');
      if (subscriber.status !== 'ACTIVE') return invalidate(subscriber.status.toLowerCase());
      if (subscriber.consentEpoch !== proof.consentEpoch) return invalidate('consent_changed');

      const submitted = extractVerifiedSubmissionInput(
        proofDef,
        proof.submission.data as Record<string, unknown>,
        fields.emailFieldId,
        fields.consentFieldId,
      );
      if (!submitted || submitted.email !== subscriber.email.toLowerCase()) {
        return invalidate('submission_mismatch');
      }

      const blocked = await tx.$queryRaw<{ reason: string }[]>(
        lookupDoNotSendQuery(proof.publicationId, subscriber.email),
      );
      if (blocked.length > 0) return invalidate('do_not_send');

      // Consume the proof and write the unique FORM_SUBMITTED signal atomically.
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

      const [signal] = await tx.automationSignal.createManyAndReturn({
        data: [
          {
            publicationId: proof.publicationId,
            automationId: proof.automationId,
            versionId: proof.versionId,
            generationId: proof.generationId,
            generation: proof.generation,
            sourceKind: 'FORM_SUBMITTED',
            eventKey: `form:${proof.submissionId}`,
            subscriberId: proof.subscriberId,
            consentEpoch: proof.consentEpoch,
            occurredAt: proof.submission.createdAt,
            context: {
              formId: proof.formId,
              formVersionId: proof.formVersionId,
              submissionId: proof.submissionId,
            },
          },
        ],
        skipDuplicates: true,
        select: { id: true },
      });
      if (signal) {
        await tx.automationFormProof.update({
          where: { id: proof.id },
          data: { signalId: signal.id },
        });
      }

      return { confirmed: true as const };
    });

    if (!outcome.confirmed) throw invalidConfirmation();
    return { confirmed: true };
  }
}
