import { Inject, Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { copyName } from '../common/copy-name.js';
import { apiError } from '../common/errors.js';
import { toPage, type PageQuery } from '../common/pagination.js';
import { Prisma, type AutomationState } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { canonical, type NewsletterDesign } from '../templates/template-design.js';
import { buildAutomationAttention, hasAutomationAttention } from './automation-attention.js';
import { runCommand } from './automation-commands.js';
import type {
  CopyAutomationInput,
  CopyEmailInput,
  CreateAutomationInput,
  RenameAutomationInput,
  SaveDraftInput,
  SaveEmailInput,
} from './automation-drafts.schemas.js';
import { AutomationEmailSourcesService, copiedFrom, type Provenance } from './automation-email-sources.service.js';
import { unavailableFormGraph } from './automation-form-repair.js';
import { compareLiveDraft } from './automation-live-changes.js';
import { AUTOMATIONS_CLOCK, beforeCursor } from './automations.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';
import { deriveWorkflowSchedule } from './workflow-schedule.js';
import { createWorkflowStarter } from './workflow-starters.js';
import {
  validateDraftWorkflow,
  validateEmailDesignDraft,
  validatePublishWorkflow,
  type WorkflowIssue,
} from './workflow-validation.js';
import { WORKFLOW_DEFAULTS, WORKFLOW_SCHEMA_VERSION, type WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;
type EmailContent = { design: NewsletterDesign; source: Provenance | null };
type StepEmail = EmailContent & { stepId: string };

export const AUTOMATION_SELECT = {
  id: true,
  name: true,
  state: true,
  revision: true,
  draftGraph: true,
  liveVersionId: true,
  liveVersion: {
    select: {
      id: true,
      number: true,
      sourceRevision: true,
      graph: true,
      triggerType: true,
      createdAt: true,
    },
  },
  firstActivatedAt: true,
  lastActivatedAt: true,
  offReason: true,
  drainMode: true,
  lastFormId: true,
  lastFormName: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AutomationSelect;
export type AutomationRow = Prisma.AutomationGetPayload<{ select: typeof AUTOMATION_SELECT }>;
type Row = AutomationRow;
const SELECT = AUTOMATION_SELECT;

const REVISION_SELECT = {
  id: true, stepId: true, revision: true, subject: true, preheader: true, source: true, createdAt: true,
} satisfies Prisma.AutomationEmailRevisionSelect;
type RevisionRow = Prisma.AutomationEmailRevisionGetPayload<{ select: typeof REVISION_SELECT }>;

/** Deliveries and open-rate metrics don't exist yet: null, not zero. */
const NOT_MEASURED = 'not_available_yet';
const DRAFT_METRIC_REASON = 'draft';

const BLANK_GRAPH: WorkflowGraph = {
  schemaVersion: WORKFLOW_SCHEMA_VERSION,
  trigger: { type: 'SIGNUP' },
  audience: { type: 'EVERYONE' },
  reEntry: WORKFLOW_DEFAULTS.reEntry,
  first: null,
  steps: [],
};

const graphOf = (row: { draftGraph: Prisma.JsonValue }) => row.draftGraph as unknown as WorkflowGraph;
const json = (value: unknown) => value as Prisma.InputJsonValue;
const emailSteps = (graph: WorkflowGraph) => graph.steps.filter((step) => step.type === 'EMAIL');

const revisionIds = (graph: WorkflowGraph) => emailSteps(graph).flatMap((step) => step.emailRevisionId ?? []);

const withRevisions = (graph: WorkflowGraph, ids: ReadonlyMap<string, string | null>): WorkflowGraph => ({
  ...graph,
  steps: graph.steps.map((step) =>
    step.type === 'EMAIL' && ids.has(step.id) ? { ...step, emailRevisionId: ids.get(step.id)! } : step,
  ),
});

/** `prefix` is where the checked value sits in the request body. */
export const invalid = (code: string, issues: WorkflowIssue[], prefix: string, status = 400) =>
  apiError(
    status,
    code,
    issues[0].message,
    issues.map(({ path, message }) => ({ path: [prefix, path].filter(Boolean).join('.'), message })),
    { issues },
  );

function requireEmailStep(row: Row, stepId: string) {
  const step = emailSteps(graphOf(row)).find((s) => s.id === stepId);
  if (!step) throw apiError(404, 'step_not_found', 'This automation has no email step with that id');
  return step;
}

export function requireRevision(row: { revision: number }, expected: number, lost = 'Your changes were not saved.') {
  if (row.revision !== expected)
    throw apiError(409, 'version_conflict', `This automation changed since you opened it. ${lost}`, undefined, {
      currentRevision: row.revision,
    });
}

const emailSummary = (row: RevisionRow) => ({
  emailRevisionId: row.id,
  emailRevision: row.revision,
  subject: row.subject,
  preheader: row.preheader,
  source: row.source,
  savedAt: row.createdAt.toISOString(),
});

/** One email with its document. `revision` is the automation's, to send with the next edit. */
const emailView = (stepId: string, revision: number, row: (RevisionRow & { design: unknown }) | null) => ({
  stepId,
  revision,
  ...(row
    ? { ...emailSummary(row), design: row.design }
    : { emailRevisionId: null, emailRevision: null, subject: '', preheader: '', source: null, savedAt: null, design: null }),
});

function revisionData(m: Membership, automationId: string, revision: number, { stepId, design, source }: StepEmail) {
  const { subject, preheader } = design.email.root.props;
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  return {
    publicationId: m.publicationId,
    automationId,
    stepId,
    revision,
    design: json(design),
    subject: text(subject),
    preheader: text(preheader),
    source: source ?? Prisma.DbNull,
    createdById: m.userId,
  };
}

/**
 * Readers inside, draining, held and finished per automation, over all its versions. A run whose
 * reader left, or left and came back, or whose generation is canceled/reversibly fenced is out
 * at once, even before the worker ends it. The subscriber is joined by id alone (the foreign key
 * ties the publication): with both, PostgreSQL may scan every subscriber per run while new rows
 * have no statistics.
 */
async function runCounts(db: Tx, publicationId: string, automationId?: string) {
  const groups = await db.$queryRaw<
    { automationId: string; status: string; reason: string | null; draining: boolean; count: number }[]
  >`
    SELECT e.automation_id AS "automationId", e.status::text AS status,
           CASE WHEN e.status = 'FAILED'::"AutomationEnrollmentStatus" THEN e.reason ELSE e.hold_reason END AS reason,
           CASE WHEN e.status = 'RUNNING'::"AutomationEnrollmentStatus" THEN g.draining ELSE false END AS draining,
           count(*)::int AS count
    FROM automation_enrollments e
    JOIN automations a ON a.publication_id = e.publication_id AND a.id = e.automation_id AND a.deleted_at IS NULL
    JOIN automation_activation_generations g ON g.id = e.generation_id
    JOIN subscribers s ON s.id = e.subscriber_id
    WHERE e.publication_id = ${publicationId}::uuid
      ${automationId ? Prisma.sql`AND e.automation_id = ${automationId}::uuid` : Prisma.empty}
      AND (
        e.status IN ('COMPLETED'::"AutomationEnrollmentStatus", 'FAILED'::"AutomationEnrollmentStatus")
        OR (
          e.status = 'RUNNING'::"AutomationEnrollmentStatus"
          AND NOT g.canceled
          AND g.pending_cancel_until IS NULL
          AND s.status = 'ACTIVE'::"SubscriberStatus"
          AND s.automation_consent_epoch = e.consent_epoch
        )
      )
    GROUP BY 1, 2, 3, 4`;
  /** Of one automation, or of all. */
  return (id?: string) => {
    const own = groups.filter((g) => !id || g.automationId === id);
    const total = (some: typeof own) => some.reduce((sum, g) => sum + g.count, 0);
    const running = own.filter((g) => g.status === 'RUNNING');
    const heldByReason = new Map<string, number>();
    for (const g of running) {
      if (g.reason) heldByReason.set(g.reason, (heldByReason.get(g.reason) ?? 0) + g.count);
    }
    const held = [...heldByReason.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const failed = own.filter((g) => g.status === 'FAILED').toSorted((a, b) => b.count - a.count);
    return {
      inside: total(running),
      drainingCount: total(running.filter((g) => g.draining)),
      completed: total(own.filter((g) => g.status === 'COMPLETED')),
      held: held.reduce((sum, [, count]) => sum + count, 0),
      holds: held.map(([reason, count]) => ({ reason, count })),
      failed: total(failed),
      failures: failed.map(({ reason, count }) => ({ reason, count })),
      holdReason: held[0]?.[0] ?? null, // the most common one
    };
  };
}

type UndoAvailability = { operation: string; expiresAt: string };

async function activeUndosByAutomation(
  db: Tx,
  publicationId: string,
  actorId: string | undefined,
  automationIds: readonly string[],
  now: Date,
): Promise<Map<string, { resultRevision: number; undo: UndoAvailability }>> {
  const out = new Map<string, { resultRevision: number; undo: UndoAvailability }>();
  if (!actorId || !automationIds.length) return out;
  const rows = await db.automationUndo.findMany({
    where: {
      publicationId,
      actorId,
      automationId: { in: [...automationIds] },
      status: 'ACTIVE',
      expiresAt: { gt: now },
    },
    select: { automationId: true, operation: true, resultRevision: true, expiresAt: true },
    orderBy: { createdAt: 'desc' },
  });
  for (const row of rows) {
    if (!out.has(row.automationId)) {
      out.set(row.automationId, {
        resultRevision: row.resultRevision,
        undo: { operation: row.operation, expiresAt: row.expiresAt.toISOString() },
      });
    }
  }
  return out;
}

/**
 * Automation drafts and their emails. Every edit names the revision it was based on and
 * takes the row's lock, so of two edits of one revision only the first is saved. Nothing
 * here queues or sends an email.
 */
@Injectable()
export class AutomationDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: WorkflowReferencesService,
    private readonly sources: AutomationEmailSourcesService,
    @Inject(AUTOMATIONS_CLOCK) private readonly now: () => Date,
  ) {}

  async list(publicationId: string, query: PageQuery, actorId?: string) {
    // One snapshot, so the summary and the rows agree.
    const [rows, states, runs, undos] = await this.prisma.$transaction(
      async (tx) => {
        const listRows = await tx.automation.findMany({
          where: { publicationId, deletedAt: null, ...beforeCursor(query.cursor, 'updatedAt') },
          select: SELECT,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: query.limit + 1,
        });
        return [
          listRows,
          await tx.automation.groupBy({ by: ['state'], where: { publicationId, deletedAt: null }, _count: true }),
          await runCounts(tx, publicationId),
          await activeUndosByAutomation(
            tx,
            publicationId,
            actorId,
            listRows.slice(0, query.limit).map((r) => r.id),
            this.now(),
          ),
        ] as const;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const count = (state: AutomationState) => states.find((s) => s.state === state)?._count ?? 0;
    const page = toPage(
      rows,
      query.limit,
      (row) => ({ updatedAt: row.updatedAt.toISOString(), id: row.id }),
      (row) => {
        const draft = graphOf(row);
        const live = row.liveVersion ? (row.liveVersion.graph as unknown as WorkflowGraph) : null;
        const activeGraph = row.state === 'ON' && live ? live : draft;
        const runCount = runs(row.id);
        const undoEntry = undos.get(row.id);
        const undo = undoEntry && undoEntry.resultRevision === row.revision ? undoEntry.undo : null;
        const metrics =
          row.state === 'DRAFT'
            ? {
                inside: null,
                completed: null,
                openRate: null,
                needsAttention: null,
                draining: null,
                drainingCount: null,
                unavailableReason: DRAFT_METRIC_REASON,
              }
            : {
                inside: runCount.inside,
                completed: runCount.completed,
                openRate: null,
                needsAttention: hasAutomationAttention({
                  offReason: row.offReason,
                  holdCount: runCount.held,
                  failedCount: runCount.failed,
                }),
                draining: runCount.drainingCount > 0,
                drainingCount: runCount.drainingCount,
                unavailableReason: NOT_MEASURED,
              };
        return {
          id: row.id,
          name: row.name,
          state: row.state,
          revision: row.revision,
          trigger: activeGraph.trigger,
          emailCount: emailSteps(activeGraph).length,
          liveVersion: row.liveVersion
            ? { id: row.liveVersion.id, number: row.liveVersion.number, publishedAt: row.liveVersion.createdAt.toISOString() }
            : null,
          hasUnpublishedChanges: live ? canonical(draft) !== canonical(live) : true,
          offReason: row.offReason,
          lastForm: row.lastFormId ? { id: row.lastFormId, name: row.lastFormName } : null,
          drainMode: row.drainMode,
          undo,
          metrics,
          firstActivatedAt: row.firstActivatedAt?.toISOString() ?? null,
          lastActivatedAt: row.lastActivatedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        };
      },
    );
    return {
      ...page,
      summary: {
        draft: count('DRAFT'),
        on: count('ON'),
        off: count('OFF'),
        metrics: { sent: null, opened: null, newsletterOpened: null, insideNow: runs().inside, unavailableReason: NOT_MEASURED },
      },
    };
  }

  async get(publicationId: string, automationId: string, actorId?: string) {
    return this.view(this.prisma, publicationId, await this.find(this.prisma, publicationId, automationId), actorId);
  }

  create(m: Membership, key: string | undefined, input: CreateAutomationInput) {
    return runCommand(this.prisma, m, { operation: 'CREATE', key, request: input }, async (tx) => {
      const starter = input.starterKey
        ? createWorkflowStarter(input.starterKey, await this.sources.starterPublication(tx, m.publicationId))
        : null;
      const emails = Object.values(starter?.emails ?? {}).map(({ stepId, design, starterVersion }): StepEmail => ({
        stepId,
        design,
        source: { type: 'WORKFLOW_STARTER', id: starter!.key, version: starterVersion, stepId },
      }));
      return this.createWith(tx, m, { name: input.name, state: 'DRAFT', graph: starter?.graph ?? BLANK_GRAPH }, emails);
    });
  }

  /** The draft with its own copy of every email. It starts with no history and is never on. */
  copy(m: Membership, automationId: string, key: string | undefined, { expectedRevision }: CopyAutomationInput) {
    const { publicationId } = m;
    const request = { automationId: automationId.toLowerCase(), expectedRevision };
    return runCommand(this.prisma, m, { operation: 'COPY', key, request }, async (tx) => {
      const from = await this.lock(tx, publicationId, automationId, expectedRevision);
      const graph = graphOf(from);
      const copies = await tx.automation.findMany({
        where: { publicationId, deletedAt: null, name: { startsWith: 'Copy of ', mode: 'insensitive' } },
        select: { name: true },
      });
      const state = from.firstActivatedAt ? 'OFF' : 'DRAFT';
      const saved = await tx.automationEmailRevision.findMany({
        where: { id: { in: revisionIds(graph) }, publicationId, automationId: from.id },
        select: { id: true, stepId: true, design: true, source: true },
      });
      const emails = saved.map(({ id, stepId, design, source }): StepEmail => ({
        stepId,
        design: design as unknown as NewsletterDesign,
        source: copiedFrom(id, source),
      }));
      return this.createWith(tx, m, { name: copyName(from.name, copies), state, graph }, emails);
    });
  }

  rename(m: Membership, automationId: string, { expectedRevision, name }: RenameAutomationInput) {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, m.publicationId, automationId, expectedRevision);
      return this.view(tx, m.publicationId, await this.update(tx, m, row.id, { name }), m.userId);
    });
  }

  saveDraft(m: Membership, automationId: string, input: SaveDraftInput) {
    const { graph, issues } = validateDraftWorkflow(input.graph);
    if (!graph) throw invalid('invalid_workflow', issues, 'graph');
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, m.publicationId, automationId, input.expectedRevision);
      await this.checkEmailRevisions(tx, m.publicationId, row.id, graph);
      return this.view(tx, m.publicationId, await this.update(tx, m, row.id, { draftGraph: json(graph) }), m.userId);
    });
  }

  async getEmail(publicationId: string, automationId: string, stepId: string) {
    const row = await this.find(this.prisma, publicationId, automationId);
    const { emailRevisionId } = requireEmailStep(row, stepId);
    const email = emailRevisionId && (await this.savedEmail(this.prisma, publicationId, row.id, emailRevisionId));
    return emailView(stepId, row.revision, email || null);
  }

  saveEmail(m: Membership, automationId: string, stepId: string, input: SaveEmailInput) {
    return this.prisma.$transaction((tx) =>
      this.replaceEmail(tx, m, automationId, stepId, input.expectedRevision, async (row, emailRevisionId) => {
        const saved = emailRevisionId ? await this.savedEmail(tx, m.publicationId, row.id, emailRevisionId) : null;
        // Edited content may still be the paid content it was copied from.
        const source = (saved?.source ?? null) as Provenance | null;
        if (input.design !== undefined) return { design: input.design, source };
        if (!saved) throw apiError(422, 'email_required', 'Save the email content before its subject and preview text');
        const design = saved.design as unknown as NewsletterDesign;
        const props = {
          ...design.email.root.props,
          ...(input.subject !== undefined && { subject: input.subject }),
          ...(input.preheader !== undefined && { preheader: input.preheader }),
        };
        return {
          design: { ...design, email: { ...design.email, root: { ...design.email.root, props } } },
          source,
        };
      }),
    );
  }

  /** The draft and which emails are in it, without their designs, in the order of the steps. */
  async forPreflight(publicationId: string, automationId: string, expectedRevision: number, db: Tx = this.prisma) {
    const row = await this.find(db, publicationId, automationId);
    requireRevision(row, expectedRevision, 'Load it again to check it.');
    const graph = graphOf(row);
    const saved = await db.automationEmailRevision.findMany({
      where: { id: { in: revisionIds(graph) }, publicationId, automationId: row.id },
      select: { id: true, stepId: true, source: true },
    });
    const byStep = new Map(saved.map((email) => [email.stepId, email]));
    return { row, graph, emails: emailSteps(graph).flatMap((step) => byStep.get(step.id) ?? []) };
  }

  /** `notices` tell the writer what differs from the original. */
  copyEmail(m: Membership, automationId: string, stepId: string, key: string | undefined, input: CopyEmailInput) {
    const request = { automationId: automationId.toLowerCase(), stepId, ...input };
    return runCommand(this.prisma, m, { operation: 'COPY_EMAIL', key, request }, async (tx) => {
      const { notices, ...content } = await this.sources.load(tx, m.publicationId, input.source);
      const email = await this.replaceEmail(tx, m, automationId, stepId, input.expectedRevision, () => Promise.resolve(content));
      return { ...email, notices };
    });
  }

  /** Adds an email revision and points the step at it, as one change of the automation. */
  private async replaceEmail(
    tx: Tx,
    m: Membership,
    automationId: string,
    stepId: string,
    expectedRevision: number,
    content: (row: Row, emailRevisionId: string | null) => Promise<{ design: unknown; source: Provenance | null }>,
  ) {
    const row = await this.lock(tx, m.publicationId, automationId, expectedRevision);
    const { emailRevisionId } = requireEmailStep(row, stepId);
    const { design: input, source } = await content(row, emailRevisionId);
    const { valid, design, issues } = validateEmailDesignDraft(input, stepId);
    if (!valid || !design) throw invalid('invalid_email', issues, 'design');
    const last = await tx.automationEmailRevision.aggregate({
      where: { automationId: row.id, stepId },
      _max: { revision: true },
    });
    // The lock keeps these numbers from clashing.
    const email = await tx.automationEmailRevision.create({
      data: revisionData(m, row.id, (last._max.revision ?? 0) + 1, { stepId, design, source }),
      select: { ...REVISION_SELECT, design: true },
    });
    const graph = withRevisions(graphOf(row), new Map([[stepId, email.id]]));
    const updated = await this.update(tx, m, row.id, { draftGraph: json(graph) });
    return emailView(stepId, updated.revision, email);
  }

  private async createWith(
    tx: Tx,
    m: Membership,
    { name, state, graph }: { name: string; state: AutomationState; graph: WorkflowGraph },
    emails: StepEmail[],
  ) {
    const { id } = await tx.automation.create({
      data: { publicationId: m.publicationId, name, state, draftGraph: json(graph), createdById: m.userId, updatedById: m.userId },
      select: { id: true },
    });
    const saved = await tx.automationEmailRevision.createManyAndReturn({
      data: emails.map((email) => revisionData(m, id, 1, email)),
      select: { id: true, stepId: true },
    });
    const ids = new Map(saved.map((email) => [email.stepId, email.id]));
    const row = await tx.automation.update({
      where: { id },
      data: { draftGraph: json(withRevisions(graph, ids)) },
      select: SELECT,
    });
    return this.view(tx, m.publicationId, row, m.userId);
  }

  private savedEmail(db: Tx, publicationId: string, automationId: string, id: string) {
    return db.automationEmailRevision.findFirstOrThrow({
      where: { id, publicationId, automationId },
      select: { ...REVISION_SELECT, design: true },
    });
  }

  /** A step may only use content saved for that same step of this automation. */
  private async checkEmailRevisions(tx: Tx, publicationId: string, automationId: string, graph: WorkflowGraph) {
    const used = graph.steps.flatMap((step, index) =>
      step.type === 'EMAIL' && step.emailRevisionId ? [{ stepId: step.id, id: step.emailRevisionId, index }] : [],
    );
    const found = await tx.automationEmailRevision.findMany({
      where: { publicationId, automationId, id: { in: used.map((u) => u.id) } },
      select: { id: true, stepId: true },
    });
    const stepOf = new Map(found.map((r) => [r.id, r.stepId]));
    const issues = used
      .filter((u) => stepOf.get(u.id) !== u.stepId)
      .map(({ stepId, index }) => ({
        code: 'invalid_email_revision',
        stepId,
        path: `steps.${index}.emailRevisionId`,
        message: 'Use an email that was saved for this step of this automation',
      }));
    if (issues.length) throw invalid('invalid_email_revision', issues, 'graph', 422);
  }

  private update(tx: Tx, m: Membership, id: string, data: Prisma.AutomationUpdateInput) {
    return tx.automation.update({
      where: { id },
      data: { ...data, revision: { increment: 1 }, updatedById: m.userId },
      select: SELECT,
    });
  }

  private async find(db: Tx, publicationId: string, id: string) {
    const row = await db.automation.findFirst({ where: { id, publicationId, deletedAt: null }, select: SELECT });
    if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
    return row;
  }

  /** Locks the automation and refuses an edit that was based on an older revision. Signups can still refer to it. */
  private async lock(tx: Tx, publicationId: string, id: string, expectedRevision: number) {
    await tx.$queryRaw`SELECT id FROM automations WHERE publication_id = ${publicationId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    const row = await this.find(tx, publicationId, id);
    requireRevision(row, expectedRevision);
    return row;
  }

  async view(db: Tx, publicationId: string, row: Row, actorId?: string) {
    const graph = graphOf(row);
    const live = row.liveVersion ? (row.liveVersion.graph as unknown as WorkflowGraph) : null;
    const liveDraft = live && compareLiveDraft(live, graph);
    const hasUnpublishedChanges = liveDraft?.hasChanges ?? true;
    const { timezone } = await db.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { timezone: true },
    });
    const emails = await db.automationEmailRevision.findMany({
      where: { publicationId, automationId: row.id, id: { in: revisionIds(graph) } },
      select: REVISION_SELECT,
    });
    const { holdReason: _holdReason, holds, drainingCount, ...counts } = (await runCounts(db, publicationId, row.id))();
    const extraUnknownDeliveries =
      row.state === 'DRAFT'
        ? 0
        : await db.automationDelivery.count({
            where: {
              publicationId,
              automationId: row.id,
              state: 'UNKNOWN',
              enrollment: { NOT: { status: 'FAILED', reason: 'send_unknown' } },
            },
          });
    const attentionFailures = extraUnknownDeliveries
      ? [
          ...counts.failures.filter((f) => f.reason !== 'send_unknown'),
          {
            reason: 'send_unknown',
            count:
              (counts.failures.find((f) => f.reason === 'send_unknown')?.count ?? 0) +
              extraUnknownDeliveries,
          },
        ]
      : counts.failures;
    const { attentionReason, attention } = buildAutomationAttention({
      state: row.state,
      offReason: row.offReason,
      holds,
      failures: attentionFailures,
    });
    const undos = await activeUndosByAutomation(db, publicationId, actorId, [row.id], this.now());
    const undoEntry = undos.get(row.id);
    const undo = undoEntry && undoEntry.resultRevision === row.revision ? undoEntry.undo : null;
    const allowedChangeScopes = row.state === 'ON' && liveDraft?.hasChanges
      ? ['NEW_ONLY', ...(liveDraft.unsentUnavailableReason ? [] : ['UNSENT_AND_NEW'])]
      : [];
    const allowedCommands = [
      'RENAME',
      'SAVE_DRAFT',
      'SAVE_EMAIL',
      'COPY_EMAIL',
      'COPY',
      'DELETE',
      ...(row.state === 'ON'
        ? ['TURN_OFF_FINISH', 'TURN_OFF_STOP', ...(allowedChangeScopes.length ? ['PREFLIGHT', 'PUBLISH_CHANGES'] : [])]
        : ['PREFLIGHT', 'ACTIVATE', ...(row.state === 'OFF' && drainingCount > 0 ? ['TURN_OFF_STOP'] : [])]),
      ...(!hasUnpublishedChanges && unavailableFormGraph(row) ? ['REPAIR_FORM'] : []),
      ...(undo ? ['UNDO'] : []),
    ];
    const metrics =
      row.state === 'DRAFT'
        ? { inside: null, completed: null, held: null, failed: null, failures: null, unavailableReason: DRAFT_METRIC_REASON }
        : { ...counts, unavailableReason: null };
    return {
      id: row.id,
      name: row.name,
      state: row.state,
      revision: row.revision,
      graph,
      emails: emails.map((email) => ({ stepId: email.stepId, ...emailSummary(email) })),
      schedule: deriveWorkflowSchedule(graph, { publicationTimezone: timezone }),
      issues: [
        ...validatePublishWorkflow(graph).issues,
        ...(await this.references.validateTenantReferences(publicationId, graph, db)),
      ],
      liveVersion:
        row.liveVersion && live
          ? {
              id: row.liveVersion.id,
              number: row.liveVersion.number,
              sourceRevision: row.liveVersion.sourceRevision,
              trigger: live.trigger,
              emailCount: emailSteps(live).length,
              publishedAt: row.liveVersion.createdAt.toISOString(),
            }
          : null,
      hasUnpublishedChanges,
      offReason: row.offReason,
      lastForm: row.lastFormId ? { id: row.lastFormId, name: row.lastFormName } : null,
      drainMode: row.drainMode,
      draining: row.state === 'DRAFT' ? null : drainingCount > 0,
      drainingCount: row.state === 'DRAFT' ? null : drainingCount,
      attentionReason,
      attention,
      undo,
      allowedCommands,
      allowedChangeScopes,
      metrics,
      firstActivatedAt: row.firstActivatedAt?.toISOString() ?? null,
      lastActivatedAt: row.lastActivatedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
