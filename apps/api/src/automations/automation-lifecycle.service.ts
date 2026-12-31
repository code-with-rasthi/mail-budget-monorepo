import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission, type Permission } from '../access/permissions.js';
import { requireMembership } from '../access/publication-access.guard.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import {
  Prisma,
  type AutomationState,
  type AutomationUndoOperation,
} from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { contended } from '../segments/segment-errors.js';
import { runCommand } from './automation-commands.js';
import { activeSignupAutomations } from './automation-confirmations.js';
import { estimateDrainLastDueAt } from './automation-drain-estimate.js';
import { AUTOMATION_SELECT, AutomationDraftsService, requireRevision } from './automation-drafts.service.js';
import { invalidateFormProofs, isFormConfirmationReady, isFormOffReason } from './automation-form-trigger.js';
import {
  parseIfMatchRevision,
  type TurnOffAutomationInput,
  type UndoAutomationInput,
} from './automation-lifecycle.schemas.js';
import { refreshQueuedContent } from './automation-live-changes.js';
import { freezeVersion, openGeneration, retireGenerationForPublish } from './automation-publishing.js';
import { cancelOpenSteps, endRunsWithoutConsent } from './automation-reconciliation.js';
import {
  lockAutomationRegistryExclusive,
  MAX_REGISTRY_LOCK_WAIT_MS,
  REGISTRY_LOCK_RETRY_DELAYS,
  REGISTRY_LOCK_TIMEOUT_MS,
  registryBusyError,
} from './automation-registry-lock.js';
import { stopTests } from './automation-tests.service.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { formReferenceIssues } from './workflow-references.service.js';
import { WORKFLOW_DEFAULTS, type WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const SECOND = 1000;
const UNDO_WINDOW_MS = WORKFLOW_DEFAULTS.undoWindowSeconds * SECOND;
export const POST_REGISTRY_LOCK_TIMEOUT = '250ms';
/** Enrollments marked REMOVED per bounded batch transaction during STOP / DELETE sweep. */
export const STOP_SWEEP_BATCH_SIZE = 1_000;
const FINALIZE_AUTOMATIONS_PER_PASS = 50;

const TURN_OFF_PERMISSIONS = ['publication.update', 'posts.publish'] as const;
const DELETE_BASE_PERMISSIONS = ['publication.update'] as const;
const UNDO_BASE_PERMISSIONS = ['publication.update'] as const;

type FencedGenSnapshot = {
  id: string;
  wasOpen: boolean;
  wasDraining: boolean;
  pendingCancelUntil: string;
};

type OpenGenSnapshot = {
  id: string;
  versionId: string;
  triggerType: string;
  triggerResourceId: string | null;
  welcomePolicy: string | null;
};

type ActiveSignupRef = {
  id: string;
  liveVersionId: string | null;
};

type SignupRoutingSnapshot = {
  welcomeEnabled: boolean;
  otherActiveSignupAutomations: ActiveSignupRef[];
};

type UndoSnapshot = {
  state: AutomationState;
  liveVersionId: string | null;
  offReason: string | null;
  drainMode: string | null;
  openGeneration: OpenGenSnapshot | null;
  signupRouting?: SignupRoutingSnapshot | null;
  fencedGenerations: FencedGenSnapshot[];
  closedGenerationId: string | null;
  trackedGenerationIds?: string[];
  insideAtOperation: number;
};

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createAutomationUndo(
  tx: Tx,
  input: {
    publicationId: string;
    automationId: string;
    actorId: string;
    operation: AutomationUndoOperation;
    requiredPermissions: Permission[];
    beforeRevision: number;
    resultRevision: number;
    now: Date;
    expiresAt?: Date;
    snapshot: UndoSnapshot;
  },
) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = input.expiresAt ?? new Date(input.now.getTime() + UNDO_WINDOW_MS);
  await tx.automationUndo.create({
    data: {
      publicationId: input.publicationId,
      automationId: input.automationId,
      actorId: input.actorId,
      tokenHash: hashToken(token),
      operation: input.operation,
      requiredPermissions: input.requiredPermissions,
      beforeRevision: input.beforeRevision,
      resultRevision: input.resultRevision,
      snapshot: input.snapshot as unknown as Prisma.InputJsonValue,
      expiresAt,
      createdAt: input.now,
    },
    select: { id: true },
  });
  return { token, operation: input.operation, expiresAt: expiresAt.toISOString() };
}

/**
 * Permanently finalizes any pending reversible STOP/DELETE cancel on `automationId` and
 * invalidates its active undo tokens. Call inside a transaction that holds the exclusive
 * registry lock and has locked the automation row.
 */
export async function finalizePendingCancelsInTx(
  tx: Tx,
  publicationId: string,
  automationId: string,
  now: Date,
) {
  await tx.automationUndo.updateMany({
    where: { publicationId, automationId, status: 'ACTIVE' },
    data: { status: 'INVALIDATED' },
  });
  await tx.$executeRaw`
    UPDATE automation_activation_generations
    SET canceled = true,
        canceled_at = COALESCE(canceled_at, ${now}),
        pending_cancel_until = NULL,
        draining = false,
        cancel_reason = COALESCE(cancel_reason, 'generation_canceled'),
        cancel_swept_at = NULL
    WHERE publication_id = ${publicationId}::uuid
      AND automation_id = ${automationId}::uuid
      AND pending_cancel_until IS NOT NULL`;
}

/**
 * Lifecycle commands for automations: turning off (FINISH / STOP), soft delete,
 * short-lived undo (30 s), and bounded-batch finalization of stopped/deleted runs.
 */
@Injectable()
export class AutomationLifecycleService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationLifecycleService.name);
  private running: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly drafts: AutomationDraftsService,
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
      while (!this.stopping) {
        const { finalizedGenerations, batchesRun, clearedDraining } = await this.runFinalizationPass(this.clock(), {
          maxBatches: 10,
        });
        if (!finalizedGenerations && !batchesRun && !clearedDraining) break;
      }
    } catch (err) {
      this.logger.error(`Automation lifecycle finalizer: ${String(err)}`);
    }
  }

  /**
   * Turns an automation off in either FINISH (close admission, let current runs drain)
   * or STOP (immediately fence all open and draining generations; reversibly held for 30 s,
   * then swept to REMOVED in bounded batches).
   */
  async turnOff(m: Membership, automationId: string, key: string | undefined, input: TurnOffAutomationInput) {
    if (!hasPermission(m.role, 'posts.publish'))
      throw apiError(403, 'forbidden', 'Your role in this publication does not allow turning automations off');

    const request = {
      automationId: automationId.toLowerCase(),
      expectedRevision: input.expectedRevision,
      mode: input.mode,
    };

    return withLockRetry((registryLockTimeoutMs) =>
      runCommand(
        this.prisma,
        m,
        { operation: 'TURN_OFF', key, request, permissions: TURN_OFF_PERMISSIONS },
        async (tx) => {
          const { liveMember, now } = await this.acquireLocks(
            tx,
            m,
            automationId,
            TURN_OFF_PERMISSIONS,
            registryLockTimeoutMs,
          );
          const row = await tx.automation.findFirst({
            where: { id: automationId, publicationId: m.publicationId, deletedAt: null },
            select: {
              id: true,
              state: true,
              revision: true,
              liveVersionId: true,
              offReason: true,
              drainMode: true,
              publication: { select: { timezone: true } },
            },
          });
          if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
          requireRevision(row, input.expectedRevision, 'Load it again before turning it off.');
          if (row.state === 'DRAFT')
            throw apiError(409, 'not_on', 'Turn this automation on before turning it off');

          // Finalize any already-expired reversible windows on this automation before acting.
          await this.finalizeExpiredOnAutomation(tx, m.publicationId, row.id, now);

          if (input.mode === 'FINISH') {
            if (row.state !== 'ON') throw apiError(409, 'already_off', 'This automation is already off');
            await finalizePendingCancelsInTx(tx, m.publicationId, row.id, now);
            const pinnedGens = await tx.automationActivationGeneration.findMany({
              where: { publicationId: m.publicationId, automationId: row.id, acceptsPinnedAdmissions: true },
              select: { id: true, triggerType: true },
            });
            if (pinnedGens.length) {
              const pinnedIds = pinnedGens.map((g) => g.id);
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

            const openGen = await tx.automationActivationGeneration.findFirst({
              where: { publicationId: m.publicationId, automationId: row.id, closedAt: null, canceled: false },
              orderBy: { generation: 'desc' },
            });
            const signupRouting =
              openGen?.triggerType === 'SIGNUP' ? await this.captureSignupRouting(tx, m.publicationId, row.id) : null;
            const estimate = await estimateDrainLastDueAt(
              tx,
              m.publicationId,
              row.id,
              row.publication.timezone,
              now,
            );
            const openGenInside = openGen ? await this.countActiveRunsInGenerations(tx, m.publicationId, [openGen.id]) : 0;
            if (openGen) {
              await tx.automationActivationGeneration.update({
                where: { id: openGen.id },
                data: { closedAt: now, draining: openGenInside > 0 },
              });
            }
            const closedFormGenIds = [
              ...(openGen?.triggerType === 'FORM_SUBMITTED' ? [openGen.id] : []),
              ...pinnedGens.filter((g) => g.triggerType === 'FORM_SUBMITTED').map((g) => g.id),
            ];
            if (closedFormGenIds.length)
              await invalidateFormProofs(tx, { publicationId: m.publicationId, generationIds: closedFormGenIds, reason: 'generation_closed', now });

            const updated = await tx.automation.update({
              where: { id: row.id },
              data: {
                state: 'OFF',
                offReason: 'manual_finish',
                drainMode: 'FINISH',
                revision: { increment: 1 },
                updatedById: liveMember.userId,
              },
              select: AUTOMATION_SELECT,
            });

            const drainingGens = await tx.automationActivationGeneration.findMany({
              where: {
                publicationId: m.publicationId,
                automationId: row.id,
                canceled: false,
                pendingCancelUntil: null,
                OR: [{ draining: true }, { enrollments: { some: { status: 'RUNNING' } } }],
              },
              select: { id: true },
            });
            const trackedGenerationIds = [
              ...new Set([
                ...(openGen ? [openGen.id] : []),
                ...pinnedGens.map((g) => g.id),
                ...drainingGens.map((g) => g.id),
              ]),
            ];

            const undo = await createAutomationUndo(tx, {
              publicationId: m.publicationId,
              automationId: row.id,
              actorId: liveMember.userId,
              operation: 'TURN_OFF_FINISH',
              requiredPermissions: [...TURN_OFF_PERMISSIONS],
              beforeRevision: row.revision,
              resultRevision: updated.revision,
              now,
              snapshot: {
                state: 'ON',
                liveVersionId: row.liveVersionId,
                offReason: row.offReason,
                drainMode: row.drainMode,
                openGeneration: openGen
                  ? {
                      id: openGen.id,
                      versionId: openGen.versionId,
                      triggerType: openGen.triggerType,
                      triggerResourceId: openGen.triggerResourceId,
                      welcomePolicy: openGen.welcomePolicy,
                    }
                  : null,
                signupRouting,
                fencedGenerations: [],
                closedGenerationId: openGen?.id ?? null,
                trackedGenerationIds,
                insideAtOperation: estimate.insideCount,
              },
            });

            const view = await this.drafts.view(tx, m.publicationId, updated, liveMember.userId);
            return {
              ...view,
              mode: 'FINISH' as const,
              insideCount: estimate.insideCount,
              estimatedLastDueAt: estimate.estimatedLastDueAt,
              estimatedLastDueAtUnavailableReason: estimate.estimatedLastDueAtUnavailableReason,
              undo,
            };
          }

          // STOP mode: allowed while ON, or while OFF with draining/active runs.
          const toFence = await this.findGenerationsToFence(tx, m.publicationId, row.id);
          if (row.state !== 'ON' && toFence.length === 0)
            throw apiError(409, 'already_off', 'This automation is already off');

          await finalizePendingCancelsInTx(tx, m.publicationId, row.id, now);
          const insideCount = await this.countActiveRunsInGenerations(
            tx,
            m.publicationId,
            toFence.map((g) => g.id),
          );
          const expiresAt = new Date(now.getTime() + UNDO_WINDOW_MS);

          for (const gen of toFence) {
            await tx.automationActivationGeneration.update({
              where: { id: gen.id },
              data: {
                closedAt: gen.closedAt ?? now,
                acceptsPinnedAdmissions: false,
                draining: false,
                canceledAt: now,
                pendingCancelUntil: expiresAt,
                cancelReason: 'generation_canceled',
                cancelSweptAt: null,
              },
            });
          }

          const updated = await tx.automation.update({
            where: { id: row.id },
            data: {
              state: 'OFF',
              offReason: isFormOffReason(row.offReason) ? row.offReason : 'manual_stop',
              drainMode: 'STOP',
              revision: { increment: 1 },
              updatedById: liveMember.userId,
            },
            select: AUTOMATION_SELECT,
          });

          const openGen = toFence.find((g) => g.closedAt === null) ?? null;
          const fencedFormGenIds = toFence.filter((g) => g.triggerType === 'FORM_SUBMITTED').map((g) => g.id);
          if (fencedFormGenIds.length)
            await invalidateFormProofs(tx, { publicationId: m.publicationId, generationIds: fencedFormGenIds, reason: 'generation_canceled', now });
          const signupRouting =
            row.state === 'ON' && openGen?.triggerType === 'SIGNUP'
              ? await this.captureSignupRouting(tx, m.publicationId, row.id)
              : null;
          const undo = await createAutomationUndo(tx, {
            publicationId: m.publicationId,
            automationId: row.id,
            actorId: liveMember.userId,
            operation: 'TURN_OFF_STOP',
            requiredPermissions: [...TURN_OFF_PERMISSIONS],
            beforeRevision: row.revision,
            resultRevision: updated.revision,
            now,
            expiresAt,
            snapshot: {
              state: row.state,
              liveVersionId: row.liveVersionId,
              offReason: row.offReason,
              drainMode: row.drainMode,
              openGeneration: openGen
                ? {
                    id: openGen.id,
                    versionId: openGen.versionId,
                    triggerType: openGen.triggerType,
                    triggerResourceId: openGen.triggerResourceId,
                    welcomePolicy: openGen.welcomePolicy,
                  }
                : null,
              signupRouting,
              fencedGenerations: toFence.map((g) => ({
                id: g.id,
                wasOpen: g.closedAt === null,
                wasDraining: g.draining,
                pendingCancelUntil: expiresAt.toISOString(),
              })),
              closedGenerationId: null,
              insideAtOperation: insideCount,
            },
          });

          const view = await this.drafts.view(tx, m.publicationId, updated, liveMember.userId);
          return {
            ...view,
            mode: 'STOP' as const,
            insideCount,
            estimatedLastDueAt: null,
            estimatedLastDueAtUnavailableReason: 'stopped',
            undo,
          };
        },
      ),
    );
  }

  /**
   * Soft-deletes an automation using If-Match for the expected revision.
   * Fences all open and draining generations like STOP, hides from ordinary reads,
   * retains history, and returns a 30-second undo token.
   */
  async remove(m: Membership, automationId: string, key: string | undefined, ifMatchHeader: string | undefined) {
    const expectedRevision = parseIfMatchRevision(ifMatchHeader);
    const request = { automationId: automationId.toLowerCase(), expectedRevision };

    return withLockRetry((registryLockTimeoutMs) =>
      runCommand(
        this.prisma,
        m,
        { operation: 'DELETE', key, request, permissions: DELETE_BASE_PERMISSIONS },
        async (tx) => {
          const { liveMember, now } = await this.acquireLocks(
            tx,
            m,
            automationId,
            DELETE_BASE_PERMISSIONS,
            registryLockTimeoutMs,
          );
          const row = await tx.automation.findFirst({
            where: { id: automationId, publicationId: m.publicationId, deletedAt: null },
            select: {
              id: true,
              state: true,
              revision: true,
              liveVersionId: true,
              offReason: true,
              drainMode: true,
            },
          });
          if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
          if (row.state === 'ON' && !hasPermission(liveMember.role, 'posts.publish'))
            throw apiError(403, 'forbidden', 'Your role in this publication does not allow deleting a live automation');
          requireRevision(row, expectedRevision, 'Load it again before deleting it.');

          await this.finalizeExpiredOnAutomation(tx, m.publicationId, row.id, now);
          await finalizePendingCancelsInTx(tx, m.publicationId, row.id, now);

          const toFence = await this.findGenerationsToFence(tx, m.publicationId, row.id);
          const fencedRuns = await this.countActiveRunsInGenerations(
            tx,
            m.publicationId,
            toFence.map((g) => g.id),
          );
          const expiresAt = new Date(now.getTime() + UNDO_WINDOW_MS);

          for (const gen of toFence) {
            await tx.automationActivationGeneration.update({
              where: { id: gen.id },
              data: {
                closedAt: gen.closedAt ?? now,
                acceptsPinnedAdmissions: false,
                draining: false,
                canceledAt: now,
                pendingCancelUntil: expiresAt,
                cancelReason: 'automation_deleted',
                cancelSweptAt: null,
              },
            });
          }

          const updated = await tx.automation.update({
            where: { id: row.id },
            data: {
              deletedAt: now,
              revision: { increment: 1 },
              updatedById: liveMember.userId,
            },
            select: { id: true, revision: true, deletedAt: true },
          });
          await stopTests(tx, { automationId: row.id }, 'automation_deleted', now);

          const openGen = toFence.find((g) => g.closedAt === null) ?? null;
          const deletedFormGenIds = toFence.filter((g) => g.triggerType === 'FORM_SUBMITTED').map((g) => g.id);
          if (deletedFormGenIds.length)
            await invalidateFormProofs(tx, { publicationId: m.publicationId, generationIds: deletedFormGenIds, reason: 'automation_deleted', now });
          const signupRouting =
            row.state === 'ON' && openGen?.triggerType === 'SIGNUP'
              ? await this.captureSignupRouting(tx, m.publicationId, row.id)
              : null;
          const undoPerms: Permission[] =
            row.state === 'ON' ? [...TURN_OFF_PERMISSIONS] : [...DELETE_BASE_PERMISSIONS];
          const undo = await createAutomationUndo(tx, {
            publicationId: m.publicationId,
            automationId: row.id,
            actorId: liveMember.userId,
            operation: 'DELETE',
            requiredPermissions: undoPerms,
            beforeRevision: row.revision,
            resultRevision: updated.revision,
            now,
            expiresAt,
            snapshot: {
              state: row.state,
              liveVersionId: row.liveVersionId,
              offReason: row.offReason,
              drainMode: row.drainMode,
              openGeneration: openGen
                ? {
                    id: openGen.id,
                    versionId: openGen.versionId,
                    triggerType: openGen.triggerType,
                    triggerResourceId: openGen.triggerResourceId,
                    welcomePolicy: openGen.welcomePolicy,
                  }
                : null,
              signupRouting,
              fencedGenerations: toFence.map((g) => ({
                id: g.id,
                wasOpen: g.closedAt === null,
                wasDraining: g.draining,
                pendingCancelUntil: expiresAt.toISOString(),
              })),
              closedGenerationId: null,
              insideAtOperation: fencedRuns,
            },
          });

          return {
            id: updated.id,
            revision: updated.revision,
            deletedAt: updated.deletedAt!.toISOString(),
            fencedRuns,
            undo,
          };
        },
      ),
    );
  }

  /**
   * Undoes a recent lifecycle command or live publish within its 30-second window.
   * Bound to actor, publication, automation and revision. Never resends accepted emails,
   * never replays events from the off interval, and never undoes consent changes or edits.
   */
  async undo(m: Membership, automationId: string, key: string | undefined, input: UndoAutomationInput) {
    const tokenHash = hashToken(input.token);
    const request = {
      automationId: automationId.toLowerCase(),
      expectedRevision: input.expectedRevision,
      tokenHash,
    };

    return withLockRetry((registryLockTimeoutMs) =>
      runCommand(
        this.prisma,
        m,
        { operation: 'UNDO', key, request, permissions: UNDO_BASE_PERMISSIONS },
        async (tx) => {
          const { liveMember, now } = await this.acquireLocks(
            tx,
            m,
            automationId,
            UNDO_BASE_PERMISSIONS,
            registryLockTimeoutMs,
          );

          const [lockedUndo] = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM automation_undos
            WHERE token_hash = ${tokenHash}
              AND publication_id = ${m.publicationId}::uuid
              AND automation_id = ${automationId}::uuid
            FOR UPDATE NOWAIT`;
          if (!lockedUndo) throw apiError(404, 'undo_not_found', 'Undo token not found');
          const undoRow = await tx.automationUndo.findUniqueOrThrow({ where: { id: lockedUndo.id } });

          if (undoRow.actorId !== liveMember.userId)
            throw apiError(403, 'forbidden', 'Only the person who made this change can undo it');
          for (const perm of undoRow.requiredPermissions as Permission[]) {
            if (!hasPermission(liveMember.role, perm))
              throw apiError(403, 'forbidden', 'Your role in this publication does not allow undoing this change');
          }

          if (undoRow.status === 'USED')
            throw apiError(409, 'undo_already_used', 'This change was already undone');
          if (undoRow.status === 'INVALIDATED')
            throw apiError(409, 'undo_conflict', 'This automation changed after that action, so it cannot be undone');
          if (undoRow.status === 'EXPIRED' || now >= undoRow.expiresAt)
            throw apiError(409, 'undo_expired', 'The undo window for this change has ended');

          const row = await tx.automation.findFirst({
            where: { id: automationId, publicationId: m.publicationId },
            select: { id: true, state: true, revision: true, deletedAt: true, liveVersionId: true },
          });
          if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');

          requireRevision(row, input.expectedRevision, 'Load it again before undoing.');
          if (row.revision !== undoRow.resultRevision)
            throw apiError(409, 'undo_conflict', 'This automation changed after that action, so it cannot be undone');

          if (undoRow.operation === 'DELETE' && row.deletedAt === null)
            throw apiError(409, 'undo_conflict', 'This automation is no longer deleted');
          const liveChanges = undoRow.operation === 'PUBLISH_CHANGES';
          if (undoRow.operation !== 'DELETE' && (row.deletedAt !== null || row.state !== (liveChanges ? 'ON' : 'OFF')))
            throw apiError(409, 'undo_conflict', 'This automation changed after that action, so it cannot be undone');

          const snapshot = undoRow.snapshot as unknown as UndoSnapshot;
          if (snapshot.state === 'ON' && snapshot.openGeneration?.triggerType === 'SIGNUP') {
            await tx.$queryRaw`
              SELECT publication_id FROM email_settings
              WHERE publication_id = ${m.publicationId}::uuid
              FOR SHARE NOWAIT`;
            const settings = await tx.emailSettings.findUnique({
              where: { publicationId: m.publicationId },
              select: { welcomeEmailEnabled: true },
            });
            const priorWelcomeEnabled = snapshot.signupRouting?.welcomeEnabled ?? snapshot.openGeneration.welcomePolicy === 'BOTH';
            if (!priorWelcomeEnabled && settings?.welcomeEmailEnabled)
              throw apiError(
                409,
                'undo_conflict',
                'Your welcome email was turned on after this change, so it cannot be undone',
              );

            if (snapshot.signupRouting) {
              const currentSignups = await activeSignupAutomations(tx, m.publicationId, row.id);
              const priorPairs = new Set(
                snapshot.signupRouting.otherActiveSignupAutomations.map(
                  (other) => `${other.id}:${other.liveVersionId ?? ''}`,
                ),
              );
              if (currentSignups.versions.some((other) => !priorPairs.has(`${other.id}:${other.liveVersionId ?? ''}`)))
                throw apiError(
                  409,
                  'undo_conflict',
                  'Another signup automation was turned on or changed after this change, so it cannot be undone',
                );
            }
          }

          let restoredVersionGraph: WorkflowGraph | null = null;
          let restoredForm: { id: string; name: string } | null = null;
          if (snapshot.state === 'ON' && snapshot.liveVersionId) {
            const version = await tx.automationVersion.findFirstOrThrow({
              where: { id: snapshot.liveVersionId, publicationId: m.publicationId, automationId: row.id },
              select: { graph: true },
            });
            restoredVersionGraph = version.graph as unknown as WorkflowGraph;
            const { trigger } = restoredVersionGraph;
            if (trigger.type === 'FORM_SUBMITTED') {
              if (!trigger.formId || !trigger.emailFieldId || !trigger.consentFieldId)
                throw apiError(409, 'undo_conflict', 'This change cannot be undone. The form binding is incomplete.');
              await tx.$queryRaw`
                SELECT id FROM forms
                WHERE publication_id = ${m.publicationId}::uuid AND id = ${trigger.formId}::uuid
                FOR SHARE NOWAIT`;
              const issues = [
                ...(await formReferenceIssues(tx, m.publicationId, trigger)),
                ...(isFormConfirmationReady(this.config)
                  ? []
                  : [{
                      code: 'form_identity_unavailable',
                      stepId: null,
                      path: 'trigger',
                      message: 'Form-triggered automations require reader verification, which is not enabled yet.',
                    }]),
              ];
              if (issues.length)
                throw apiError(409, 'undo_conflict', `This change cannot be undone. ${issues[0].message}`, undefined, { issues });
              restoredForm = await tx.form.findFirst({
                where: { publicationId: m.publicationId, id: trigger.formId },
                select: { id: true, name: true },
              });
            }
          }

          // Verify fenced generations have not been finalized yet.
          const fencedIds = snapshot.fencedGenerations.map((g) => g.id);
          if (fencedIds.length) {
            const gens = await tx.automationActivationGeneration.findMany({
              where: { publicationId: m.publicationId, automationId: row.id, id: { in: fencedIds } },
              select: { id: true, canceled: true, pendingCancelUntil: true },
            });
            const byId = new Map(gens.map((g) => [g.id, g]));
            for (const f of snapshot.fencedGenerations) {
              const current = byId.get(f.id);
              if (!current || current.canceled || !current.pendingCancelUntil)
                throw apiError(409, 'undo_expired', 'The undo window for this change has ended');
            }
          }

          const trackedGenIds = [
            ...new Set([
              ...fencedIds,
              ...(snapshot.closedGenerationId ? [snapshot.closedGenerationId] : []),
              ...(snapshot.trackedGenerationIds ?? []),
            ]),
          ];

          // Reconcile any raw-SQL consent loss during the window before counting resumed runs.
          if (trackedGenIds.length) {
            const lostConsentSubs = await tx.$queryRaw<{ id: string }[]>`
              SELECT DISTINCT s.id
              FROM automation_enrollments e
              JOIN subscribers s ON s.id = e.subscriber_id
              WHERE e.publication_id = ${m.publicationId}::uuid
                AND e.automation_id = ${row.id}::uuid
                AND e.generation_id = ANY(${trackedGenIds}::uuid[])
                AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
                AND (s.status <> 'ACTIVE'::"SubscriberStatus" OR s.automation_consent_epoch <> e.consent_epoch)
              ORDER BY s.id`;
            if (lostConsentSubs.length) {
              const lockedSubs = await tx.$queryRaw<{ id: string }[]>`
                SELECT id FROM subscribers
                WHERE publication_id = ${m.publicationId}::uuid
                  AND id = ANY(${lostConsentSubs.map((s) => s.id)}::uuid[])
                ORDER BY id
                FOR NO KEY UPDATE SKIP LOCKED`;
              await endRunsWithoutConsent(tx, lockedSubs.map((s) => s.id), now);
            }
          }

          // Count active runs resuming, consent-changed runs, and runs that completed/failed during the window.
          let activeRunsResumed = 0;
          let consentChangedRuns = 0;
          let endedDuringWindowRuns = 0;
          const activeByGen = new Map<string, number>();

          if (trackedGenIds.length) {
            const activeRows = await tx.$queryRaw<{ generationId: string; count: number }[]>`
              SELECT e.generation_id AS "generationId", count(*)::int AS count
              FROM automation_enrollments e
              JOIN subscribers s ON s.id = e.subscriber_id
              WHERE e.publication_id = ${m.publicationId}::uuid
                AND e.automation_id = ${row.id}::uuid
                AND e.generation_id = ANY(${trackedGenIds}::uuid[])
                AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
                AND s.status = 'ACTIVE'::"SubscriberStatus"
                AND s.automation_consent_epoch = e.consent_epoch
              GROUP BY 1`;
            for (const r of activeRows) {
              activeByGen.set(r.generationId, r.count);
              activeRunsResumed += r.count;
            }

            const endedRows = await tx.$queryRaw<{ status: string; count: number }[]>`
              SELECT e.status::text AS status, count(*)::int AS count
              FROM automation_enrollments e
              WHERE e.publication_id = ${m.publicationId}::uuid
                AND e.automation_id = ${row.id}::uuid
                AND e.generation_id = ANY(${trackedGenIds}::uuid[])
                AND e.ended_at >= ${undoRow.createdAt}
                AND (
                  e.status IN (
                    'EXITED'::"AutomationEnrollmentStatus",
                    'COMPLETED'::"AutomationEnrollmentStatus",
                    'FAILED'::"AutomationEnrollmentStatus"
                  )
                  OR (e.status = 'REMOVED'::"AutomationEnrollmentStatus" AND e.reason = 'taken_out')
                )
              GROUP BY 1`;
            for (const r of endedRows) {
              if (r.status === 'EXITED') consentChangedRuns += r.count;
              else endedDuringWindowRuns += r.count;
            }
          }

          // Un-fence reversibly fenced generations. They stay closed (so pending signals/batches from
          // before the stop never replay) and mark draining = true while their existing runs finish.
          // AutomationSendingService.claim() skips fenced generations, so delivery retry delays are
          // never rewritten and resume untouched once pendingCancelUntil is cleared.
          for (const f of snapshot.fencedGenerations) {
            const hasActive = (activeByGen.get(f.id) ?? 0) > 0;
            await tx.automationActivationGeneration.update({
              where: { id: f.id },
              data: {
                canceledAt: null,
                pendingCancelUntil: null,
                cancelReason: null,
                draining: hasActive,
              },
            });
          }

          const automation = { publicationId: m.publicationId, automationId: row.id };
          const restoredGraph = liveChanges ? restoredVersionGraph : null;
          const welcomePolicy = snapshot.openGeneration?.welcomePolicy ?? null;
          let nextVersion = snapshot.openGeneration && {
            id: snapshot.openGeneration.versionId,
            triggerType: snapshot.openGeneration.triggerType,
            triggerResourceId: snapshot.openGeneration.triggerResourceId,
          };
          if (restoredGraph) {
            const overrides = { ...automation, publishRevision: undoRow.resultRevision };
            const removed = await tx.automationEmailOverride.findMany({ where: overrides });
            await tx.automationEmailOverride.deleteMany({ where: overrides });
            await refreshQueuedContent(tx, automation, removed, now);
            await retireGenerationForPublish(tx, automation, now);
            nextVersion = await freezeVersion(tx, automation, restoredGraph, row.revision + 1,
              liveMember.userId, { audience: 'FUTURE', welcomePolicy, undoOf: undoRow.resultRevision }, welcomePolicy === 'REPLACE');
          }
          const newGen = snapshot.state === 'ON' && nextVersion
            ? await openGeneration(tx, automation, nextVersion, now, welcomePolicy)
            : null;

          const updated = await tx.automation.update({
            where: { id: row.id },
            data: {
              deletedAt: null,
              state: snapshot.state,
              offReason: snapshot.offReason,
              drainMode: snapshot.drainMode,
              ...(restoredGraph && {
                draftGraph: restoredGraph as Prisma.InputJsonValue,
                liveVersionId: nextVersion!.id,
                lastFormId: restoredForm?.id ?? null,
                lastFormName: restoredForm?.name ?? null,
              }),
              revision: { increment: 1 },
              updatedById: liveMember.userId,
            },
            select: AUTOMATION_SELECT,
          });

          await tx.automationUndo.update({
            where: { id: undoRow.id },
            data: { status: 'USED', usedAt: now },
          });

          const view = await this.drafts.view(tx, m.publicationId, updated, liveMember.userId);
          const restored = {
            automationRestored: undoRow.operation === 'DELETE',
            state: snapshot.state,
            admissionReopened: newGen !== null,
            activeRunsResumed,
          };
          const notRestored = {
            missedEventsReplayed: false as const,
            sentEmailsRecalled: false as const,
            consentChangedRuns,
            endedDuringWindowRuns,
            skippedSignalsOrBatchesReplayed: false as const,
          };
          return {
            ...view,
            undoneOperation: undoRow.operation,
            generation: newGen
              ? { id: newGen.id, number: newGen.generation, openedAt: newGen.openedAt.toISOString() }
              : null,
            restored,
            notRestored,
            summary: formatUndoSummary(undoRow.operation, restored, notRestored),
          };
        },
      ),
    );
  }

  /**
   * Background and test-callable pass:
   * 1. Finalizes generations whose 30-second reversible undo window has ended (`canceled = true`).
   * 2. Sweeps RUNNING enrollments of canceled generations to REMOVED in bounded batches,
   *    canceling open steps and QUEUED deliveries while leaving SENDING/ACCEPTED emails intact.
   * Works independently of AUTOMATIONS_DISPATCH_ENABLED and AUTOMATIONS_ADMISSION_ENABLED.
   */
  async runFinalizationPass(
    at?: Date,
    options: { maxBatches?: number; batchSize?: number } = {},
  ): Promise<{
    finalizedGenerations: number;
    sweptRuns: number;
    canceledDeliveries: number;
    clearedDraining: number;
    batchesRun: number;
  }> {
    const now = at ?? this.clock();
    const batchSize = options.batchSize ?? STOP_SWEEP_BATCH_SIZE;
    const maxBatches = options.maxBatches ?? Number.POSITIVE_INFINITY;

    const finalizedGenerations = await this.finalizeExpiredWindows(now);
    const { sweptRuns, canceledDeliveries, batchesRun } = await this.sweepCanceledGenerations(
      now,
      batchSize,
      maxBatches,
    );
    const clearedDraining = await this.clearEmptyDrainingGenerations();
    return { finalizedGenerations, sweptRuns, canceledDeliveries, clearedDraining, batchesRun };
  }

  /** Closes any closed draining generation that has no RUNNING enrollments left (covers FINISH vs last-run races). */
  private clearEmptyDrainingGenerations(): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE automation_activation_generations
      SET draining = false
      WHERE id = ANY(ARRAY(
        SELECT g.id
        FROM automation_activation_generations g
        WHERE g.draining = true
          AND g.closed_at IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM automation_enrollments e
            WHERE e.publication_id = g.publication_id
              AND e.automation_id = g.automation_id
              AND e.generation_id = g.id
              AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
          )
        ORDER BY g.publication_id, g.id
        LIMIT 100
        FOR UPDATE SKIP LOCKED
      ))`;
  }

  private async finalizeExpiredWindows(now: Date): Promise<number> {
    // Mark expired ACTIVE undo tokens (for FINISH or DRAFT deletes that have no pendingCancelUntil too).
    await this.prisma.automationUndo.updateMany({
      where: { status: 'ACTIVE', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });

    const due = await this.prisma.$queryRaw<{ publicationId: string; automationId: string }[]>`
      SELECT DISTINCT publication_id AS "publicationId", automation_id AS "automationId"
      FROM automation_activation_generations
      WHERE pending_cancel_until IS NOT NULL
        AND pending_cancel_until <= ${now}
      LIMIT ${FINALIZE_AUTOMATIONS_PER_PASS}`;

    let finalized = 0;
    for (const { publicationId, automationId } of due) {
      if (this.stopping) break;
      try {
        const count = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${POST_REGISTRY_LOCK_TIMEOUT}'`);
          await lockAutomationRegistryExclusive(tx, publicationId);
          await tx.$queryRaw`
            SELECT id FROM publications WHERE id = ${publicationId}::uuid FOR NO KEY UPDATE NOWAIT`;
          await tx.$queryRaw`
            SELECT id FROM automations WHERE publication_id = ${publicationId}::uuid AND id = ${automationId}::uuid FOR UPDATE NOWAIT`;
          await tx.$queryRaw`
            SELECT id FROM automation_activation_generations
            WHERE publication_id = ${publicationId}::uuid AND automation_id = ${automationId}::uuid
            ORDER BY generation ASC
            FOR UPDATE NOWAIT`;
          return this.finalizeExpiredOnAutomation(tx, publicationId, automationId, now);
        });
        finalized += count;
      } catch (err) {
        if (!contended(err)) throw err;
        // Another command holds the lock; next pass will re-check.
      }
    }
    return finalized;
  }

  private async finalizeExpiredOnAutomation(
    tx: Tx,
    publicationId: string,
    automationId: string,
    now: Date,
  ): Promise<number> {
    await tx.automationUndo.updateMany({
      where: { publicationId, automationId, status: 'ACTIVE', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    return tx.$executeRaw`
      UPDATE automation_activation_generations
      SET canceled = true,
          canceled_at = COALESCE(canceled_at, ${now}),
          pending_cancel_until = NULL,
          draining = false,
          cancel_reason = COALESCE(cancel_reason, 'generation_canceled'),
          cancel_swept_at = NULL
      WHERE publication_id = ${publicationId}::uuid
        AND automation_id = ${automationId}::uuid
        AND pending_cancel_until IS NOT NULL
        AND pending_cancel_until <= ${now}`;
  }

  private async sweepCanceledGenerations(now: Date, batchSize: number, maxBatches: number) {
    let sweptRuns = 0;
    let canceledDeliveries = 0;
    let batchesRun = 0;
    const skippedPublications = new Set<string>();

    while (!this.stopping && batchesRun < maxBatches) {
      const skipped = [...skippedPublications];
      const excludeSkipped = skipped.length
        ? Prisma.sql`AND publication_id <> ALL(${skipped}::uuid[])`
        : Prisma.empty;
      const gens = await this.prisma.$queryRaw<
        {
          id: string;
          publicationId: string;
          automationId: string;
          cancelReason: string | null;
          canceledAt: Date | null;
          closedAt: Date | null;
        }[]
      >`
        SELECT id, publication_id AS "publicationId", automation_id AS "automationId",
               cancel_reason AS "cancelReason", canceled_at AS "canceledAt", closed_at AS "closedAt"
        FROM automation_activation_generations
        WHERE canceled = true AND cancel_swept_at IS NULL
          ${excludeSkipped}
        ORDER BY canceled_at ASC NULLS FIRST, id ASC
        LIMIT 20`;
      if (!gens.length) break;

      let progressed = false;
      for (const gen of gens) {
        if (this.stopping || batchesRun >= maxBatches) break;
        if (skippedPublications.has(gen.publicationId)) continue;
        const reason = gen.cancelReason ?? 'generation_canceled';
        const cancelAt = gen.canceledAt ?? gen.closedAt ?? now;
        const endedAt = cancelAt < now ? cancelAt : now;
        let result: { count: number; strayCount: number; done: boolean };
        try {
          result = await this.prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${POST_REGISTRY_LOCK_TIMEOUT}'`);
            // Canonical lock order step 2 before step 14 (runs -> steps -> deliveries).
            await lockPublication(tx, gen.publicationId);
            const locked = await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM automation_enrollments
              WHERE publication_id = ${gen.publicationId}::uuid
                AND automation_id = ${gen.automationId}::uuid
                AND generation_id = ${gen.id}::uuid
                AND status = 'RUNNING'::"AutomationEnrollmentStatus"
              ORDER BY id
              LIMIT ${batchSize}
              FOR UPDATE SKIP LOCKED`;

            if (locked.length) {
              const ids = locked.map((r) => r.id);
              await tx.$executeRaw`
                UPDATE automation_enrollments
                SET status = 'REMOVED'::"AutomationEnrollmentStatus",
                    reason = ${reason},
                    ended_at = ${endedAt},
                    current_step_id = NULL,
                    next_run_at = NULL,
                    hold_reason = NULL,
                    held_at = NULL,
                    lease_token = NULL,
                    leased_until = NULL,
                    revision = revision + 1,
                    updated_at = ${now}
                WHERE id = ANY(${ids}::uuid[])`;
              await cancelOpenSteps(tx, ids, now);
            }

            // Cancel any remaining QUEUED deliveries on runs that already ended.
            let stray = 0;
            if (locked.length < batchSize) {
              stray = await tx.$executeRaw`
                UPDATE automation_deliveries d
                SET state = 'CANCELED'::"AutomationDeliveryState",
                    lease_token = NULL,
                    leased_until = NULL,
                    updated_at = ${now}
                WHERE d.id = ANY(ARRAY(
                  SELECT q.id
                  FROM automation_deliveries q
                  JOIN automation_enrollments e ON e.id = q.enrollment_id
                  WHERE q.publication_id = ${gen.publicationId}::uuid
                    AND q.automation_id = ${gen.automationId}::uuid
                    AND e.generation_id = ${gen.id}::uuid
                    AND e.status <> 'RUNNING'::"AutomationEnrollmentStatus"
                    AND q.state = 'QUEUED'::"AutomationDeliveryState"
                  ORDER BY q.id
                  LIMIT ${batchSize}
                  FOR UPDATE OF q SKIP LOCKED
                ))`;
            }

            if (locked.length < batchSize && stray < batchSize) {
              // Confirm no momentarily-locked RUNNING enrollments, in-flight SENDING deliveries,
              // or stray QUEUED deliveries remain before marking this generation swept.
              const [remaining] = await tx.$queryRaw<{ anyRunning: boolean; anySending: boolean; anyQueued: boolean }[]>`
                SELECT
                  EXISTS (
                    SELECT 1 FROM automation_enrollments e
                    WHERE e.publication_id = ${gen.publicationId}::uuid
                      AND e.automation_id = ${gen.automationId}::uuid
                      AND e.generation_id = ${gen.id}::uuid
                      AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
                  ) AS "anyRunning",
                  EXISTS (
                    SELECT 1 FROM automation_deliveries d
                    JOIN automation_enrollments e ON e.id = d.enrollment_id
                    WHERE d.publication_id = ${gen.publicationId}::uuid
                      AND d.automation_id = ${gen.automationId}::uuid
                      AND e.generation_id = ${gen.id}::uuid
                      AND d.state = 'SENDING'::"AutomationDeliveryState"
                  ) AS "anySending",
                  EXISTS (
                    SELECT 1 FROM automation_deliveries d
                    JOIN automation_enrollments e ON e.id = d.enrollment_id
                    WHERE d.publication_id = ${gen.publicationId}::uuid
                      AND d.automation_id = ${gen.automationId}::uuid
                      AND e.generation_id = ${gen.id}::uuid
                      AND d.state = 'QUEUED'::"AutomationDeliveryState"
                  ) AS "anyQueued"`;
              if (!remaining?.anyRunning && !remaining?.anySending && !remaining?.anyQueued) {
                await tx.automationActivationGeneration.update({
                  where: { id: gen.id },
                  data: { cancelSweptAt: now },
                });
                return { count: locked.length, strayCount: stray, done: true };
              }
            }
            return { count: locked.length, strayCount: stray, done: false };
          });
        } catch (err) {
          if (!contended(err)) throw err;
          // One blocked publication must not stall sweeps for other publications; retry next pass.
          skippedPublications.add(gen.publicationId);
          continue;
        }

        const { count, strayCount, done } = result;
        sweptRuns += count;
        canceledDeliveries += strayCount;
        if (count > 0 || strayCount > 0 || done) {
          batchesRun += 1;
          progressed = true;
        }
      }
      if (!progressed) break;
    }

    return { sweptRuns, canceledDeliveries, batchesRun };
  }

  private async captureSignupRouting(
    tx: Tx,
    publicationId: string,
    automationId: string,
  ): Promise<SignupRoutingSnapshot> {
    const [settings, otherSignups] = await Promise.all([
      tx.emailSettings.findUnique({
        where: { publicationId },
        select: { welcomeEmailEnabled: true },
      }),
      activeSignupAutomations(tx, publicationId, automationId),
    ]);
    return {
      welcomeEnabled: settings?.welcomeEmailEnabled ?? false,
      otherActiveSignupAutomations: otherSignups.versions,
    };
  }

  private async findGenerationsToFence(tx: Tx, publicationId: string, automationId: string) {
    return tx.automationActivationGeneration.findMany({
      where: {
        publicationId,
        automationId,
        canceled: false,
        pendingCancelUntil: null,
        OR: [
          { closedAt: null },
          { draining: true },
          { acceptsPinnedAdmissions: true },
          { enrollments: { some: { status: 'RUNNING' } } },
        ],
      },
      orderBy: { generation: 'asc' },
    });
  }

  private async countActiveRunsInGenerations(tx: Tx, publicationId: string, generationIds: readonly string[]) {
    if (!generationIds.length) return 0;
    const [row] = await tx.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM automation_enrollments e
      JOIN subscribers s ON s.id = e.subscriber_id
      WHERE e.publication_id = ${publicationId}::uuid
        AND e.generation_id = ANY(${[...generationIds]}::uuid[])
        AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND s.status = 'ACTIVE'::"SubscriberStatus"
        AND s.automation_consent_epoch = e.consent_epoch`;
    return row?.count ?? 0;
  }

  private async acquireLocks(
    tx: Tx,
    m: Membership,
    automationId: string,
    permissions: readonly Permission[],
    registryLockTimeoutMs: number,
  ) {
    const { publicationId } = m;
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${registryLockTimeoutMs}ms'`);
    await lockAutomationRegistryExclusive(tx, publicationId);
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${POST_REGISTRY_LOCK_TIMEOUT}'`);
    await tx.$queryRaw`
      SELECT id FROM publications
      WHERE id = ${publicationId}::uuid
      FOR NO KEY UPDATE NOWAIT`;
    await tx.$queryRaw`
      SELECT user_id FROM publication_members
      WHERE publication_id = ${publicationId}::uuid AND user_id = ${m.userId}::uuid
      FOR SHARE NOWAIT`;
    const liveMember = await requireMembership(tx, publicationId, m.userId, permissions[0]);
    for (const perm of permissions.slice(1)) {
      if (!hasPermission(liveMember.role, perm))
        throw apiError(403, 'forbidden', 'Your role in this publication does not allow this');
    }
    await tx.$queryRaw`
      SELECT id FROM automations
      WHERE publication_id = ${publicationId}::uuid AND id = ${automationId}::uuid
      FOR UPDATE NOWAIT`;
    await tx.$queryRaw`
      SELECT id FROM automation_activation_generations
      WHERE publication_id = ${publicationId}::uuid AND automation_id = ${automationId}::uuid
      ORDER BY generation ASC
      FOR UPDATE NOWAIT`;
    return { liveMember, now: this.clock() };
  }
}

/** Tries a command again when something else holds what it needs, within a few seconds. */
export async function withLockRetry<T>(work: (registryLockTimeoutMs: number) => Promise<T>): Promise<T> {
  const deadline = Date.now() + MAX_REGISTRY_LOCK_WAIT_MS;
  for (let attempt = 0; ; attempt += 1) {
    const remainingMs = Math.max(100, Math.min(REGISTRY_LOCK_TIMEOUT_MS, deadline - Date.now()));
    try {
      return await work(remainingMs);
    } catch (err) {
      if (!contended(err)) throw err;
      const delay = REGISTRY_LOCK_RETRY_DELAYS[attempt];
      if (delay === undefined || Date.now() + delay >= deadline) throw registryBusyError();
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

function formatUndoSummary(
  operation: AutomationUndoOperation,
  restored: { automationRestored: boolean; state: AutomationState; admissionReopened: boolean; activeRunsResumed: number },
  notRestored: { consentChangedRuns: number; endedDuringWindowRuns: number },
): string {
  const parts: string[] = [];
  if (operation === 'PUBLISH_CHANGES') return 'Previous content restored for future events and eligible unsent emails.';
  if (operation === 'DELETE') {
    parts.push(
      restored.admissionReopened
        ? 'Automation restored and turned back on for future events.'
        : `Automation restored as ${restored.state.toLowerCase()}.`,
    );
  } else if (restored.admissionReopened) {
    parts.push('Automation turned back on for future events.');
  } else {
    parts.push('Stop undone; existing readers will continue finishing.');
  }

  if (restored.activeRunsResumed > 0) {
    parts.push(
      restored.activeRunsResumed === 1
        ? '1 active reader resumed.'
        : `${restored.activeRunsResumed} active readers resumed.`,
    );
  }
  if (notRestored.consentChangedRuns > 0) {
    parts.push(
      notRestored.consentChangedRuns === 1
        ? '1 reader whose consent changed was not restored.'
        : `${notRestored.consentChangedRuns} readers whose consent changed were not restored.`,
    );
  }
  if (notRestored.endedDuringWindowRuns > 0) {
    parts.push(
      notRestored.endedDuringWindowRuns === 1
        ? '1 run that already ended was not restarted.'
        : `${notRestored.endedDuringWindowRuns} runs that already ended were not restarted.`,
    );
  }
  if (restored.admissionReopened) {
    parts.push('Events from while it was off were not replayed.');
  }
  return parts.join(' ');
}
