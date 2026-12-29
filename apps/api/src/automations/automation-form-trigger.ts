import { createHash, randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { FormDefinition, FormField } from '../forms/form-rules.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { emailHashSql } from '../subscribers/do-not-send.js';
import { canonical } from '../templates/template-design.js';
import { tryLockAutomationRegistryExclusive } from './automation-registry-lock.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const FORM_PROOF_PURPOSE = 'FORM_AUTOMATION_CONFIRM';
export const FORM_PROOF_TTL_MS = 30 * MINUTE;
/** Events or queued notices older than 1 hour from submission expire without sending. */
export const FORM_NOTICE_MAX_AGE_MS = HOUR;
/** Finished form events are pruned shortly after completion. */
export const FORM_EVENT_RETENTION_MS = 2 * HOUR;
/** Throttle rows are pruned after the longest window (24h address allowance) plus a buffer. */
export const FORM_THROTTLE_RETENTION_MS = 25 * HOUR;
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

export function isFormOffReason(reason: string | null): boolean {
  return Object.values<string>(FORM_OFF_REASONS).some((value) => value === reason);
}

export interface FormEventTarget {
  automationId: string;
  versionId: string;
  generationId: string;
  generation: number;
  emailFieldId: string;
  consentFieldId: string;
}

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

export function formTriggerBinding(graph: Prisma.JsonValue) {
  const parsed = graph as unknown as WorkflowGraph | null;
  if (!parsed || parsed.trigger?.type !== 'FORM_SUBMITTED') return null;
  const { formId, emailFieldId, consentFieldId } = parsed.trigger;
  if (!formId || !emailFieldId || !consentFieldId) return null;
  return { formId: formId.toLowerCase(), emailFieldId, consentFieldId };
}

/**
 * Captures one raw opted-in form event per distinct (submission, address) in FormsService.submit
 * without taking the registry lock, locking subscribers or branching on whether the address belongs
 * to a reader. The consent epoch is captured via one uniform LEFT JOIN statement with no FK to
 * subscribers so concurrent subscriber deletion can never fail a public submission.
 */
export async function recordFormSubmissionEvents(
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
    submittedAt: Date;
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

  const byEmail = new Map<string, FormEventTarget[]>();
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
    list.push({
      automationId: gen.automationId,
      versionId: gen.versionId,
      generationId: gen.id,
      generation: gen.generation,
      emailFieldId: binding.emailFieldId,
      consentFieldId: binding.consentFieldId,
    });
    byEmail.set(extracted.email, list);
  }
  if (!byEmail.size) return 0;

  let inserted = 0;
  for (const [email, targets] of [...byEmail.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
    const emailHash = globalEmailHash(email);
    const eventId = randomUUID();
    const targetsJson = JSON.stringify(targets);
    const pubSql = Prisma.sql`${input.publicationId}::uuid`;
    const count = await tx.$executeRaw`
      INSERT INTO automation_form_events (
        id, publication_id, form_id, form_version_id, submission_id,
        email_hash, ip_hash, targets, subscriber_id, consent_epoch,
        submitted_at, next_attempt_at, created_at
      )
      SELECT
        ${eventId}::uuid,
        ${pubSql},
        ${input.formId}::uuid,
        ${input.formVersionId}::uuid,
        ${input.submissionId}::uuid,
        ${emailHash}::bytea,
        ${input.ipHash},
        ${targetsJson}::jsonb,
        CASE WHEN s.status = 'ACTIVE'::"SubscriberStatus" AND d.publication_id IS NULL THEN s.id ELSE NULL END,
        CASE WHEN s.status = 'ACTIVE'::"SubscriberStatus" AND d.publication_id IS NULL THEN s.automation_consent_epoch ELSE NULL END,
        ${input.submittedAt},
        ${input.submittedAt},
        ${input.submittedAt}
      FROM (SELECT 1) AS dummy
      LEFT JOIN subscribers s
        ON s.publication_id = ${pubSql}
       AND s.email = ${email}
      LEFT JOIN do_not_send d
        ON d.publication_id = ${pubSql}
       AND d.email_hash = ${emailHashSql(pubSql, Prisma.sql`${email}`)}
      ON CONFLICT (submission_id, email_hash) DO NOTHING`;
    inserted += Number(count);
  }

  return inserted;
}

/**
 * Invalidates matching proof targets (or whole proofs for unavailable forms). When every target of
 * an outstanding QUEUED/SENT proof is invalidated, the parent proof is invalidated and its token
 * digest is cleared so it can never be dispatched or confirmed.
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
  let invalidatedProofs = 0;

  if (filter.formIds?.length) {
    const formIds = [...filter.formIds];
    const exceptVersion = filter.exceptFormVersionId
      ? Prisma.sql`AND p.form_version_id <> ${filter.exceptFormVersionId}::uuid`
      : Prisma.empty;
    await tx.$executeRaw`
      UPDATE automation_form_proof_targets t
      SET invalidated_at = ${filter.now},
          invalidated_reason = ${filter.reason}
      FROM automation_form_proofs p
      WHERE t.publication_id = p.publication_id
        AND t.proof_id = p.id
        AND p.publication_id = ${filter.publicationId}::uuid
        AND p.form_id = ANY(${formIds}::uuid[])
        AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
        AND t.invalidated_at IS NULL
        ${exceptVersion}`;
    const count = await tx.$executeRaw`
      UPDATE automation_form_proofs p
      SET status = 'INVALIDATED'::"AutomationFormProofStatus",
          token_hash = NULL,
          invalidated_at = ${filter.now},
          invalidated_reason = ${filter.reason},
          updated_at = ${filter.now}
      WHERE p.publication_id = ${filter.publicationId}::uuid
        AND p.form_id = ANY(${formIds}::uuid[])
        AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
        ${exceptVersion}`;
    invalidatedProofs += Number(count);
  }

  if (filter.generationIds?.length) {
    const genIds = [...filter.generationIds];
    const exceptVersion = filter.exceptFormVersionId
      ? Prisma.sql`AND p.form_version_id <> ${filter.exceptFormVersionId}::uuid`
      : Prisma.empty;
    await tx.$executeRaw`
      UPDATE automation_form_proof_targets t
      SET invalidated_at = ${filter.now},
          invalidated_reason = ${filter.reason}
      FROM automation_form_proofs p
      WHERE t.publication_id = p.publication_id
        AND t.proof_id = p.id
        AND p.publication_id = ${filter.publicationId}::uuid
        AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
        AND t.generation_id = ANY(${genIds}::uuid[])
        AND t.invalidated_at IS NULL
        ${exceptVersion}`;
    const count = await tx.$executeRaw`
      UPDATE automation_form_proofs p
      SET status = 'INVALIDATED'::"AutomationFormProofStatus",
          token_hash = NULL,
          invalidated_at = ${filter.now},
          invalidated_reason = ${filter.reason},
          updated_at = ${filter.now}
      WHERE p.publication_id = ${filter.publicationId}::uuid
        AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
        AND NOT EXISTS (
          SELECT 1 FROM automation_form_proof_targets t
          WHERE t.publication_id = p.publication_id
            AND t.proof_id = p.id
            AND t.invalidated_at IS NULL
        )`;
    invalidatedProofs += Number(count);
  }

  return invalidatedProofs;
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
    FOR NO KEY UPDATE`;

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
  const affectedAutomationIds = affectedGenerations.map((g) => g.automationId);
  const pinnedGenerations = await tx.automationActivationGeneration.findMany({
    where: { publicationId: input.publicationId, automationId: { in: affectedAutomationIds }, acceptsPinnedAdmissions: true },
    select: { id: true },
  });
  const pinnedIds = pinnedGenerations.map((g) => g.id);
  await tx.automationActivationGeneration.updateMany({
    where: { publicationId: input.publicationId, id: { in: generationIds }, closedAt: null },
    data: { closedAt: now, draining: true },
  });
  if (pinnedIds.length) {
    await tx.$executeRaw`
      UPDATE automation_activation_generations g
      SET accepts_pinned_admissions = false,
          draining = EXISTS (
            SELECT 1 FROM automation_enrollments e
            WHERE e.publication_id = g.publication_id
              AND e.automation_id = g.automation_id
              AND e.generation_id = g.id
              AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
          )
      WHERE g.id = ANY(${pinnedIds}::uuid[])`;
  }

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
    generationIds: [...generationIds, ...pinnedIds],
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
 * Periodic reconciliation for missed form unavailability (cascade/direct deletes, orphaned forms
 * with pageId = null, raw updates) and stale/expired verification proofs and events.
 * A closed form (`acceptingSubmissions: false`) is NOT unavailable.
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
      if (!(await tryLockAutomationRegistryExclusive(tx, publicationId))) return 0; // busy: next time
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
              pageId: true,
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
        if (!form.pageId) {
          addOff(FORM_OFF_REASONS.PAGE_DELETED, gen.automationId);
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

        // Invalidate targets from older form versions whose bound fields changed.
        const olderTargets = await tx.automationFormProofTarget.findMany({
          where: {
            publicationId,
            generationId: gen.id,
            invalidatedAt: null,
            proof: {
              status: { in: ['QUEUED', 'SENT'] },
              formVersionId: { not: form.currentVersion.id },
            },
          },
          select: {
            id: true,
            proof: { select: { formVersion: { select: { definition: true } } } },
          },
        });
        const staleTargetIds = olderTargets
          .filter(
            (t) =>
              !boundFieldsEqual(
                t.proof.formVersion.definition as unknown as FormDefinition,
                liveDef,
                binding.emailFieldId,
                binding.consentFieldId,
              ),
          )
          .map((t) => t.id);
        if (staleTargetIds.length) {
          await tx.automationFormProofTarget.updateMany({
            where: { id: { in: staleTargetIds }, invalidatedAt: null },
            data: { invalidatedAt: now, invalidatedReason: FORM_OFF_REASONS.FIELDS_CHANGED },
          });
          await tx.$executeRaw`
            UPDATE automation_form_proofs p
            SET status = 'INVALIDATED'::"AutomationFormProofStatus",
                token_hash = NULL,
                invalidated_at = ${now},
                invalidated_reason = ${FORM_OFF_REASONS.FIELDS_CHANGED},
                updated_at = ${now}
            WHERE p.publication_id = ${publicationId}::uuid
              AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
              AND NOT EXISTS (
                SELECT 1 FROM automation_form_proof_targets t
                WHERE t.publication_id = p.publication_id
                  AND t.proof_id = p.id
                  AND t.invalidated_at IS NULL
              )`;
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

  const maxAgeCutoff = new Date(now.getTime() - FORM_NOTICE_MAX_AGE_MS);
  const finishedEventCutoff = new Date(now.getTime() - FORM_EVENT_RETENTION_MS);
  const throttleCutoff = new Date(now.getTime() - FORM_THROTTLE_RETENTION_MS);

  // Expire stale pending form events older than 1 hour and clear reader-identifying links.
  await prisma.automationFormEvent.updateMany({
    where: { status: 'PENDING', submittedAt: { lte: maxAgeCutoff } },
    data: {
      status: 'EXPIRED',
      processedAt: now,
      subscriberId: null,
      consentEpoch: null,
      emailHash: null,
      submissionId: null,
    },
  });
  await prisma.automationFormEvent.deleteMany({
    where: {
      status: { in: ['PROCESSED', 'EXPIRED'] },
      processedAt: { lt: finishedEventCutoff },
    },
  });

  // Invalidate targets whose generation closed or automation stopped.
  await prisma.$executeRaw`
    UPDATE automation_form_proof_targets t
    SET invalidated_at = ${now},
        invalidated_reason = CASE
          WHEN a.deleted_at IS NOT NULL THEN 'automation_deleted'
          WHEN g.canceled THEN 'generation_canceled'
          ELSE 'generation_closed'
        END
    FROM automation_form_proofs p, automation_activation_generations g, automations a
    WHERE p.publication_id = t.publication_id
      AND p.id = t.proof_id
      AND g.publication_id = t.publication_id
      AND g.automation_id = t.automation_id
      AND g.id = t.generation_id
      AND a.publication_id = t.publication_id
      AND a.id = t.automation_id
      AND t.invalidated_at IS NULL
      AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
      AND (a.deleted_at IS NOT NULL OR a.state <> 'ON'::"AutomationState" OR (g.closed_at IS NOT NULL AND NOT g.accepts_pinned_admissions) OR g.canceled)`;

  // Sweep proofs that expired (30m after send or 1h before dispatch), lost consent, lost their form/page,
  // or have no remaining valid targets.
  await prisma.$executeRaw`
    UPDATE automation_form_proofs p
    SET status = 'INVALIDATED'::"AutomationFormProofStatus",
        token_hash = NULL,
        invalidated_at = ${now},
        invalidated_reason = CASE
          WHEN p.status = 'QUEUED'::"AutomationFormProofStatus" AND p.submitted_at <= ${maxAgeCutoff} THEN 'expired_before_dispatch'
          WHEN p.status = 'SENT'::"AutomationFormProofStatus" AND p.expires_at IS NOT NULL AND p.expires_at <= ${now} THEN 'expired'
          WHEN s.status <> 'ACTIVE'::"SubscriberStatus" OR s.automation_consent_epoch <> p.consent_epoch THEN 'consent_changed'
          WHEN NOT f.is_live THEN 'form_removed'
          WHEN f.page_id IS NULL THEN 'form_page_deleted'
          ELSE 'generation_closed'
        END,
        updated_at = ${now}
    FROM subscribers s, forms f
    WHERE s.publication_id = p.publication_id
      AND s.id = p.subscriber_id
      AND f.publication_id = p.publication_id
      AND f.id = p.form_id
      AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
      AND (
        (p.status = 'QUEUED'::"AutomationFormProofStatus" AND p.submitted_at <= ${maxAgeCutoff})
        OR (p.status = 'SENT'::"AutomationFormProofStatus" AND p.expires_at IS NOT NULL AND p.expires_at <= ${now})
        OR s.status <> 'ACTIVE'::"SubscriberStatus"
        OR s.automation_consent_epoch <> p.consent_epoch
        OR NOT f.is_live
        OR f.page_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM automation_form_proof_targets t
          WHERE t.publication_id = p.publication_id
            AND t.proof_id = p.id
            AND t.invalidated_at IS NULL
        )
      )`;

  // Prune throttle rows older than the longest window (24h).
  await prisma.automationFormThrottleEvent.deleteMany({
    where: { createdAt: { lt: throttleCutoff } },
  });

  return turnedOffCount;
}
