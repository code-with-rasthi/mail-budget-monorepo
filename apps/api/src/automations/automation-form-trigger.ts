import { createHash } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { FormDefinition, FormField } from '../forms/form-rules.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import { canonical } from '../templates/template-design.js';
import { lockAutomationRegistryExclusive } from './automation-registry-lock.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const FORM_PROOF_PURPOSE = 'FORM_AUTOMATION_CONFIRM';
export const FORM_PROOF_TTL_MS = 30 * MINUTE;
export const MAX_FORM_PROOFS_PER_PUBLICATION_HOUR = 60;
export const MAX_FORM_PROOFS_PER_ADDRESS_DAY = 5;
export const MAX_FORM_PROOFS_PER_IP_HOUR = 10;

export const FORM_OFF_REASONS = {
  REMOVED: 'form_removed',
  PAGE_DELETED: 'form_page_deleted',
  FIELDS_CHANGED: 'form_fields_changed',
  ONBOARDING: 'form_onboarding_not_allowed',
  UNAVAILABLE: 'form_unavailable',
} as const;

export type FormBindingCheck =
  | { ok: true; emailField: FormField; consentField: FormField }
  | {
      ok: false;
      reason:
        | 'form_unavailable'
        | 'form_onboarding_not_allowed'
        | 'form_email_field_invalid'
        | 'form_consent_field_invalid';
    };

/**
 * Form verification notices are gated behind both the operator switch and a configured
 * public confirmation page URL. An empty URL is treated as not configured.
 */
export function isFormConfirmationReady(config: ConfigService<Env, true>): boolean {
  return (
    config.get('AUTOMATIONS_FORM_CONFIRMATION_ENABLED', { infer: true }) &&
    Boolean(config.get('AUTOMATIONS_FORM_CONFIRMATION_URL', { infer: true }))
  );
}

/** Validates that a live form definition has the bound email and checkbox fields and is not onboarding. */
export function validateLiveFormBinding(
  definition: FormDefinition | null | undefined,
  emailFieldId: string | null | undefined,
  consentFieldId: string | null | undefined,
): FormBindingCheck {
  if (!definition || !Array.isArray(definition.fields)) {
    return { ok: false, reason: 'form_unavailable' };
  }
  if (definition.subscriberOnboarding) {
    return { ok: false, reason: 'form_onboarding_not_allowed' };
  }
  const emailField = emailFieldId
    ? definition.fields.find((field) => field.id === emailFieldId && field.type === 'email')
    : undefined;
  if (!emailField) {
    return { ok: false, reason: 'form_email_field_invalid' };
  }
  const consentField = consentFieldId
    ? definition.fields.find((field) => field.id === consentFieldId && field.type === 'checkbox')
    : undefined;
  if (!consentField) {
    return { ok: false, reason: 'form_consent_field_invalid' };
  }
  return { ok: true, emailField, consentField };
}

/** True when both form versions keep the exact same bound email and consent checkbox definitions. */
export function boundFieldsEqual(
  first: FormDefinition | null | undefined,
  second: FormDefinition | null | undefined,
  emailFieldId: string | null | undefined,
  consentFieldId: string | null | undefined,
): boolean {
  const a = validateLiveFormBinding(first, emailFieldId, consentFieldId);
  const b = validateLiveFormBinding(second, emailFieldId, consentFieldId);
  if (!a.ok || !b.ok) return false;
  return (
    canonical(a.emailField) === canonical(b.emailField) &&
    canonical(a.consentField) === canonical(b.consentField)
  );
}

/**
 * Extracts the normalized email from a validated submission ONLY when the live binding is valid
 * and the designated confirmation checkbox is literally `true`. Never infers intent.
 */
export function extractVerifiedSubmissionInput(
  definition: FormDefinition | null | undefined,
  values: Record<string, unknown>,
  emailFieldId: string | null | undefined,
  consentFieldId: string | null | undefined,
): { email: string } | null {
  if (!emailFieldId || !consentFieldId) return null;
  if (!validateLiveFormBinding(definition, emailFieldId, consentFieldId).ok) return null;
  if (values[consentFieldId] !== true) return null;
  const rawEmail = values[emailFieldId];
  if (typeof rawEmail !== 'string') return null;
  const email = rawEmail.trim().toLowerCase();
  if (!email || !EMAIL.test(email)) return null;
  return { email };
}

export function globalEmailHash(email: string): Buffer<ArrayBuffer> {
  return Buffer.from(createHash('sha256').update(email.trim().toLowerCase()).digest());
}

export function hashProofToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function formTriggerBinding(graph: Prisma.JsonValue) {
  const parsed = graph as unknown as WorkflowGraph | null;
  if (!parsed || parsed.trigger?.type !== 'FORM_SUBMITTED') return null;
  const { formId, emailFieldId, consentFieldId } = parsed.trigger;
  if (!formId || !emailFieldId || !consentFieldId) return null;
  return { formId: formId.toLowerCase(), emailFieldId, consentFieldId };
}

/**
 * Called inside FormsService.submit in the same transaction after a real validated insert,
 * while holding the shared per-publication automation registry lock.
 *
 * Queues at most one verification notice per (submission, automation) for a matching ACTIVE,
 * unsuppressed reader in the same publication when the dedicated opt-in checkbox is literal `true`.
 * Never creates, subscribes or reactivates a reader, and never leaks membership via errors.
 */
export async function queueFormVerificationNotices(
  tx: Tx,
  input: {
    publicationId: string;
    formId: string;
    formVersionId: string;
    definition: FormDefinition;
    submissionId: string;
    values: Record<string, unknown>;
    ipHash: string | null;
    enabled: boolean;
    now: Date;
  },
): Promise<number> {
  if (!input.enabled || input.definition.subscriberOnboarding) return 0;

  const openGenerations = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId: input.publicationId,
      triggerType: 'FORM_SUBMITTED',
      triggerResourceId: input.formId,
      closedAt: null,
      canceled: false,
      automation: { deletedAt: null, state: 'ON' },
    },
    select: {
      id: true,
      automationId: true,
      versionId: true,
      generation: true,
      version: { select: { graph: true } },
    },
    orderBy: [{ automationId: 'asc' }],
  });
  if (!openGenerations.length) return 0;

  const byEmail = new Map<string, typeof openGenerations>();
  for (const gen of openGenerations) {
    const binding = formTriggerBinding(gen.version.graph);
    if (!binding || binding.formId !== input.formId.toLowerCase()) continue;
    const extracted = extractVerifiedSubmissionInput(
      input.definition,
      input.values,
      binding.emailFieldId,
      binding.consentFieldId,
    );
    if (!extracted) continue;
    const list = byEmail.get(extracted.email) ?? [];
    list.push(gen);
    byEmail.set(extracted.email, list);
  }
  if (!byEmail.size) return 0;

  let queued = 0;
  const hourAgo = new Date(input.now.getTime() - HOUR);
  const dayAgo = new Date(input.now.getTime() - DAY);

  for (const [email, matchingGens] of [...byEmail.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
    const emailHash = globalEmailHash(email);
    const emailHashHex = emailHash.toString('hex');

    // Run subscriber, suppression and throttle checks uniformly whether matched or not so
    // response work stays balanced. Advisory lock order: pub -> addr -> ip (never inverted).
    const subscriber = await tx.subscriber.findUnique({
      where: { publicationId_email: { publicationId: input.publicationId, email } },
      select: { id: true, status: true, automationConsentEpoch: true },
    });
    const blocked = await tx.$queryRaw<{ reason: string }[]>(
      lookupDoNotSendQuery(input.publicationId, email),
    );

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-proof-pub:${input.publicationId}`}, 0))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-proof-addr:${emailHashHex}`}, 0))`;
    if (input.ipHash) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`form-proof-ip:${input.ipHash}`}, 0))`;
    }

    const pubCount = await tx.automationFormProof.count({
      where: { publicationId: input.publicationId, createdAt: { gt: hourAgo } },
    });
    const addrCount = await tx.automationFormProof.count({
      where: { emailHash, createdAt: { gt: dayAgo } },
    });
    const ipCount = input.ipHash
      ? await tx.automationFormProof.count({
          where: { ipHash: input.ipHash, createdAt: { gt: hourAgo } },
        })
      : 0;

    if (!subscriber || subscriber.status !== 'ACTIVE' || blocked.length > 0) continue;

    const remainingPub = MAX_FORM_PROOFS_PER_PUBLICATION_HOUR - pubCount;
    const remainingAddr = MAX_FORM_PROOFS_PER_ADDRESS_DAY - addrCount;
    const remainingIp = input.ipHash ? MAX_FORM_PROOFS_PER_IP_HOUR - ipCount : matchingGens.length;
    const allowed = Math.max(0, Math.min(matchingGens.length, remainingPub, remainingAddr, remainingIp));
    if (allowed <= 0) continue;

    const { count } = await tx.automationFormProof.createMany({
      data: matchingGens.slice(0, allowed).map((gen) => ({
        publicationId: input.publicationId,
        automationId: gen.automationId,
        versionId: gen.versionId,
        generationId: gen.id,
        generation: gen.generation,
        formId: input.formId,
        formVersionId: input.formVersionId,
        submissionId: input.submissionId,
        subscriberId: subscriber.id,
        consentEpoch: subscriber.automationConsentEpoch,
        emailHash,
        ipHash: input.ipHash,
        purpose: FORM_PROOF_PURPOSE,
        status: 'QUEUED',
        nextAttemptAt: input.now,
        createdAt: input.now,
      })),
      skipDuplicates: true,
    });
    queued += count;
  }

  return queued;
}

/**
 * Invalidates all outstanding (QUEUED or SENT) verification proofs matching the filter and
 * clears their token digests so they can never be dispatched or confirmed.
 */
export async function invalidateFormProofs(
  tx: Tx,
  filter: {
    publicationId: string;
    generationIds?: readonly string[];
    formIds?: readonly string[];
    exceptFormVersionId?: string;
    reason: string;
    now: Date;
  },
): Promise<number> {
  if (filter.generationIds && !filter.generationIds.length && (!filter.formIds || !filter.formIds.length)) {
    return 0;
  }
  const { count } = await tx.automationFormProof.updateMany({
    where: {
      publicationId: filter.publicationId,
      status: { in: ['QUEUED', 'SENT'] },
      ...(filter.generationIds?.length ? { generationId: { in: [...filter.generationIds] } } : {}),
      ...(filter.formIds?.length ? { formId: { in: [...filter.formIds] } } : {}),
      ...(filter.exceptFormVersionId ? { formVersionId: { not: filter.exceptFormVersionId } } : {}),
    },
    data: {
      status: 'INVALIDATED',
      tokenHash: null,
      invalidatedAt: filter.now,
      invalidatedReason: filter.reason,
      updatedAt: filter.now,
    },
  });
  return count;
}

/**
 * Single helper for turning off dependent FORM_SUBMITTED automations when their form becomes
 * unavailable (removed on publish, page deleted, cascade-deleted, onboarding, or bound fields
 * broken). Stops new admissions, keeps running enrollments finishing (FINISH drain), preserves
 * lastFormId and lastFormName, and invalidates outstanding proofs. Milestone 6 builds repair on this.
 *
 * Caller must hold `lockAutomationRegistryExclusive(tx, publicationId)`.
 */
export async function disableAutomationsForUnavailableForms(
  tx: Tx,
  input: {
    publicationId: string;
    formIds?: readonly string[];
    automationIds?: readonly string[];
    reason: string;
    formNames?: ReadonlyMap<string, string>;
    now?: Date;
  },
): Promise<string[]> {
  const now = input.now ?? new Date();
  const formIds = input.formIds ? [...new Set(input.formIds)] : undefined;
  const automationIds = input.automationIds ? [...new Set(input.automationIds)] : undefined;
  if ((formIds && !formIds.length) || (automationIds && !automationIds.length)) return [];

  const openGenerations = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId: input.publicationId,
      triggerType: 'FORM_SUBMITTED',
      closedAt: null,
      canceled: false,
      ...(formIds ? { triggerResourceId: { in: formIds } } : {}),
      ...(automationIds ? { automationId: { in: automationIds } } : {}),
      automation: { deletedAt: null, state: 'ON' },
    },
    select: {
      id: true,
      automationId: true,
      triggerResourceId: true,
    },
    orderBy: [{ automationId: 'asc' }],
  });

  if (!openGenerations.length) {
    if (formIds?.length) {
      await invalidateFormProofs(tx, {
        publicationId: input.publicationId,
        formIds,
        reason: input.reason,
        now,
      });
    }
    return [];
  }

  const targetAutomationIds = [...new Set(openGenerations.map((g) => g.automationId))].toSorted();
  await tx.$queryRaw`
    SELECT id FROM automations
    WHERE publication_id = ${input.publicationId}::uuid
      AND id = ANY(${targetAutomationIds}::uuid[])
    ORDER BY id
    FOR UPDATE`;

  const existingAutomations = await tx.automation.findMany({
    where: { publicationId: input.publicationId, id: { in: targetAutomationIds }, deletedAt: null, state: 'ON' },
    select: { id: true, lastFormId: true, lastFormName: true },
  });
  const formLookupIds = [
    ...new Set(
      openGenerations
        .map((g) => g.triggerResourceId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const existingForms = formLookupIds.length
    ? await tx.form.findMany({
        where: { publicationId: input.publicationId, id: { in: formLookupIds } },
        select: { id: true, name: true },
      })
    : [];
  const liveAutoById = new Map(existingAutomations.map((a) => [a.id, a]));
  const dbFormNames = new Map(existingForms.map((f) => [f.id, f.name]));

  const affectedGenerations = openGenerations.filter((g) => liveAutoById.has(g.automationId));
  if (!affectedGenerations.length) return [];

  const generationIds = affectedGenerations.map((g) => g.id);
  await tx.automationActivationGeneration.updateMany({
    where: { publicationId: input.publicationId, id: { in: generationIds }, closedAt: null },
    data: { closedAt: now, draining: true },
  });

  const turnedOff: string[] = [];
  for (const gen of affectedGenerations) {
    const current = liveAutoById.get(gen.automationId);
    if (!current) continue;
    const formId = gen.triggerResourceId ?? current.lastFormId;
    const formName =
      (formId ? (input.formNames?.get(formId) ?? dbFormNames.get(formId)) : undefined) ??
      current.lastFormName ??
      null;
    await tx.automation.update({
      where: { id: current.id },
      data: {
        state: 'OFF',
        offReason: input.reason,
        drainMode: 'FINISH',
        lastFormId: formId,
        lastFormName: formName,
        revision: { increment: 1 },
      },
    });
    turnedOff.push(current.id);
  }

  await invalidateFormProofs(tx, {
    publicationId: input.publicationId,
    generationIds,
    reason: input.reason,
    now,
  });
  if (formIds?.length) {
    await invalidateFormProofs(tx, {
      publicationId: input.publicationId,
      formIds,
      reason: input.reason,
      now,
    });
  }

  return turnedOff;
}

/**
 * Reconciles form removals and live-version field changes inside FormsService.syncPublished.
 * Caller must hold `lockAutomationRegistryExclusive(tx, publicationId)`.
 */
export async function handleFormPublishedChanges(
  tx: Tx,
  input: {
    publicationId: string;
    removedForms: readonly { id: string; name: string }[];
    versionChanges: readonly {
      id: string;
      name: string;
      oldDefinition: FormDefinition | null;
      newDefinition: FormDefinition;
      newVersionId: string;
    }[];
    now?: Date;
  },
): Promise<string[]> {
  const now = input.now ?? new Date();
  const turnedOff: string[] = [];

  if (input.removedForms.length) {
    const names = new Map(input.removedForms.map((f) => [f.id, f.name]));
    turnedOff.push(
      ...(await disableAutomationsForUnavailableForms(tx, {
        publicationId: input.publicationId,
        formIds: input.removedForms.map((f) => f.id),
        reason: FORM_OFF_REASONS.REMOVED,
        formNames: names,
        now,
      })),
    );
  }

  for (const change of input.versionChanges) {
    const openGenerations = await tx.automationActivationGeneration.findMany({
      where: {
        publicationId: input.publicationId,
        triggerType: 'FORM_SUBMITTED',
        triggerResourceId: change.id,
        closedAt: null,
        canceled: false,
        automation: { deletedAt: null, state: 'ON' },
      },
      select: {
        id: true,
        automationId: true,
        version: { select: { graph: true } },
      },
    });
    if (!openGenerations.length) continue;

    const formNames = new Map([[change.id, change.name]]);
    const onboardingIds: string[] = [];
    const brokenFieldIds: string[] = [];
    const changedBoundGenIds: string[] = [];

    for (const gen of openGenerations) {
      const binding = formTriggerBinding(gen.version.graph);
      if (!binding) {
        brokenFieldIds.push(gen.automationId);
        continue;
      }
      const liveCheck = validateLiveFormBinding(
        change.newDefinition,
        binding.emailFieldId,
        binding.consentFieldId,
      );
      if (!liveCheck.ok) {
        if (liveCheck.reason === 'form_onboarding_not_allowed') onboardingIds.push(gen.automationId);
        else brokenFieldIds.push(gen.automationId);
        continue;
      }
      if (
        change.oldDefinition &&
        !boundFieldsEqual(
          change.oldDefinition,
          change.newDefinition,
          binding.emailFieldId,
          binding.consentFieldId,
        )
      ) {
        changedBoundGenIds.push(gen.id);
      }
    }

    if (onboardingIds.length) {
      turnedOff.push(
        ...(await disableAutomationsForUnavailableForms(tx, {
          publicationId: input.publicationId,
          automationIds: onboardingIds,
          reason: FORM_OFF_REASONS.ONBOARDING,
          formNames,
          now,
        })),
      );
    }
    if (brokenFieldIds.length) {
      turnedOff.push(
        ...(await disableAutomationsForUnavailableForms(tx, {
          publicationId: input.publicationId,
          automationIds: brokenFieldIds,
          reason: FORM_OFF_REASONS.FIELDS_CHANGED,
          formNames,
          now,
        })),
      );
    }
    if (changedBoundGenIds.length) {
      await invalidateFormProofs(tx, {
        publicationId: input.publicationId,
        generationIds: changedBoundGenIds,
        exceptFormVersionId: change.newVersionId,
        reason: FORM_OFF_REASONS.FIELDS_CHANGED,
        now,
      });
    }
  }

  return turnedOff;
}

/**
 * Periodic reconciliation for missed form unavailability (e.g. cascade/direct deletes or raw updates)
 * and stale/expired verification proofs. A closed form (`acceptingSubmissions: false`) is NOT unavailable.
 */
export async function reconcileUnavailableForms(prisma: PrismaService, now = new Date()): Promise<number> {
  const pubRows = await prisma.automationActivationGeneration.findMany({
    where: {
      triggerType: 'FORM_SUBMITTED',
      closedAt: null,
      canceled: false,
      automation: { deletedAt: null, state: 'ON', publication: { deletedAt: null } },
    },
    select: { publicationId: true },
    distinct: ['publicationId'],
  });

  let turnedOffCount = 0;

  for (const { publicationId } of pubRows) {
    turnedOffCount += await prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, publicationId);
      const openGenerations = await tx.automationActivationGeneration.findMany({
        where: {
          publicationId,
          triggerType: 'FORM_SUBMITTED',
          closedAt: null,
          canceled: false,
          automation: { deletedAt: null, state: 'ON', publication: { deletedAt: null } },
        },
        select: {
          id: true,
          automationId: true,
          triggerResourceId: true,
          version: { select: { graph: true } },
        },
      });
      if (!openGenerations.length) return 0;

      const formIds = [
        ...new Set(
          openGenerations
            .map((g) => g.triggerResourceId)
            .filter((id): id is string => id !== null),
        ),
      ];
      const forms = formIds.length
        ? await tx.form.findMany({
            where: { publicationId, id: { in: formIds } },
            select: {
              id: true,
              name: true,
              isLive: true,
              currentVersionId: true,
              currentVersion: { select: { id: true, definition: true } },
            },
          })
        : [];
      const formById = new Map(forms.map((f) => [f.id, f]));
      const formNames = new Map(forms.map((f) => [f.id, f.name]));

      const byReason = new Map<string, string[]>();
      const addOff = (reason: string, automationId: string) => {
        const list = byReason.get(reason) ?? [];
        list.push(automationId);
        byReason.set(reason, list);
      };

      for (const gen of openGenerations) {
        const binding = formTriggerBinding(gen.version.graph);
        const form = gen.triggerResourceId ? formById.get(gen.triggerResourceId) : undefined;
        if (!form || !form.isLive) {
          addOff(FORM_OFF_REASONS.REMOVED, gen.automationId);
          continue;
        }
        if (!form.currentVersion) {
          addOff(FORM_OFF_REASONS.UNAVAILABLE, gen.automationId);
          continue;
        }
        const liveDef = form.currentVersion.definition as unknown as FormDefinition;
        if (!binding) {
          addOff(FORM_OFF_REASONS.FIELDS_CHANGED, gen.automationId);
          continue;
        }
        const check = validateLiveFormBinding(liveDef, binding.emailFieldId, binding.consentFieldId);
        if (!check.ok) {
          addOff(
            check.reason === 'form_onboarding_not_allowed'
              ? FORM_OFF_REASONS.ONBOARDING
              : FORM_OFF_REASONS.FIELDS_CHANGED,
            gen.automationId,
          );
          continue;
        }

        // Check if any outstanding proofs for this open generation were created under an older
        // form version whose bound fields no longer match the current live version.
        const olderProofs = await tx.automationFormProof.findMany({
          where: {
            publicationId,
            generationId: gen.id,
            status: { in: ['QUEUED', 'SENT'] },
            formVersionId: { not: form.currentVersion.id },
          },
          select: {
            id: true,
            formVersion: { select: { definition: true } },
          },
        });
        const staleIds = olderProofs
          .filter(
            (p) =>
              !boundFieldsEqual(
                p.formVersion.definition as unknown as FormDefinition,
                liveDef,
                binding.emailFieldId,
                binding.consentFieldId,
              ),
          )
          .map((p) => p.id);
        if (staleIds.length) {
          await tx.automationFormProof.updateMany({
            where: { id: { in: staleIds }, status: { in: ['QUEUED', 'SENT'] } },
            data: {
              status: 'INVALIDATED',
              tokenHash: null,
              invalidatedAt: now,
              invalidatedReason: FORM_OFF_REASONS.FIELDS_CHANGED,
              updatedAt: now,
            },
          });
        }
      }

      let count = 0;
      for (const [reason, automationIds] of byReason) {
        count += (
          await disableAutomationsForUnavailableForms(tx, {
            publicationId,
            automationIds,
            reason,
            formNames,
            now,
          })
        ).length;
      }
      return count;
    });
  }

  // Sweep expired SENT proofs and proofs whose generation closed or automation stopped.
  await prisma.$executeRaw`
    UPDATE automation_form_proofs p
    SET status = 'INVALIDATED'::"AutomationFormProofStatus",
        token_hash = NULL,
        invalidated_at = ${now},
        invalidated_reason = CASE
          WHEN p.status = 'SENT'::"AutomationFormProofStatus" AND p.expires_at IS NOT NULL AND p.expires_at <= ${now} THEN 'expired'
          WHEN a.deleted_at IS NOT NULL THEN 'automation_deleted'
          WHEN g.canceled THEN 'generation_canceled'
          WHEN g.closed_at IS NOT NULL OR a.state <> 'ON'::"AutomationState" THEN 'generation_closed'
          ELSE 'consent_changed'
        END,
        updated_at = ${now}
    FROM automation_activation_generations g, automations a, subscribers s
    WHERE g.publication_id = p.publication_id
      AND g.automation_id = p.automation_id
      AND g.id = p.generation_id
      AND a.publication_id = p.publication_id
      AND a.id = p.automation_id
      AND s.publication_id = p.publication_id
      AND s.id = p.subscriber_id
      AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
      AND (
        (p.status = 'SENT'::"AutomationFormProofStatus" AND p.expires_at IS NOT NULL AND p.expires_at <= ${now})
        OR a.deleted_at IS NOT NULL
        OR a.state <> 'ON'::"AutomationState"
        OR g.closed_at IS NOT NULL
        OR g.canceled
        OR s.status <> 'ACTIVE'::"SubscriberStatus"
        OR s.automation_consent_epoch <> p.consent_epoch
      )`;

  return turnedOffCount;
}
