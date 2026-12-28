import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { copyName } from '../common/copy-name.js';
import { apiError } from '../common/errors.js';
import { toPage, type PageQuery } from '../common/pagination.js';
import { Prisma, type AutomationState } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { NewsletterDesign } from '../templates/template-design.js';
import { runCommand } from './automation-commands.js';
import type {
  CopyAutomationInput,
  CopyEmailInput,
  CreateAutomationInput,
  RenameAutomationInput,
  SaveDraftInput,
  SaveEmailInput,
} from './automation-drafts.schemas.js';
import { AutomationEmailSourcesService } from './automation-email-sources.service.js';
import { beforeCursor } from './automations.service.js';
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
type Source = { type: string; id: string };
type EmailContent = { design: NewsletterDesign; source: Source | null };

const SELECT = {
  id: true,
  name: true,
  state: true,
  revision: true,
  draftGraph: true,
  firstActivatedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AutomationSelect;
type Row = Prisma.AutomationGetPayload<{ select: typeof SELECT }>;

const REVISION_SELECT = {
  id: true, stepId: true, revision: true, subject: true, preheader: true, source: true, createdAt: true,
} satisfies Prisma.AutomationEmailRevisionSelect;
type RevisionRow = Prisma.AutomationEmailRevisionGetPayload<{ select: typeof REVISION_SELECT }>;

/** Runs and deliveries don't exist yet, so nothing was measured: null, not zero. */
const NOT_MEASURED = 'not_available_yet';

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

const withRevisions = (graph: WorkflowGraph, ids: ReadonlyMap<string, string | null>): WorkflowGraph => ({
  ...graph,
  steps: graph.steps.map((step) =>
    step.type === 'EMAIL' && ids.has(step.id) ? { ...step, emailRevisionId: ids.get(step.id)! } : step,
  ),
});

/** `prefix` is where the checked value sits in the request body. */
const invalid = (code: string, issues: WorkflowIssue[], prefix: string, status = 400) =>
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
  ) {}

  async list(publicationId: string, query: PageQuery) {
    const [rows, states] = await Promise.all([
      this.prisma.automation.findMany({
        where: { publicationId, deletedAt: null, ...beforeCursor(query.cursor, 'updatedAt') },
        select: SELECT,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      }),
      this.prisma.automation.groupBy({ by: ['state'], where: { publicationId, deletedAt: null }, _count: true }),
    ]);
    const count = (state: AutomationState) => states.find((s) => s.state === state)?._count ?? 0;
    const page = toPage(
      rows,
      query.limit,
      (row) => ({ updatedAt: row.updatedAt.toISOString(), id: row.id }),
      (row) => ({
        id: row.id,
        name: row.name,
        state: row.state,
        revision: row.revision,
        trigger: graphOf(row).trigger,
        emailCount: emailSteps(graphOf(row)).length,
        metrics: { inside: null, completed: null, openRate: null, needsAttention: null, draining: null, unavailableReason: NOT_MEASURED },
        firstActivatedAt: row.firstActivatedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }),
    );
    return {
      ...page,
      summary: {
        draft: count('DRAFT'),
        on: count('ON'),
        off: count('OFF'),
        metrics: { sent: null, opened: null, newsletterOpened: null, insideNow: null, unavailableReason: NOT_MEASURED },
      },
    };
  }

  async get(publicationId: string, automationId: string) {
    return this.view(this.prisma, publicationId, await this.find(this.prisma, publicationId, automationId));
  }

  async create(m: Membership, key: string | undefined, input: CreateAutomationInput) {
    const starter = input.starterKey
      ? createWorkflowStarter(input.starterKey, await this.sources.starterPublication(m.publicationId))
      : null;
    return runCommand(this.prisma, m, { operation: 'CREATE', key, request: input }, (tx) =>
      this.createWith(tx, m, { name: input.name, state: 'DRAFT', graph: starter?.graph ?? BLANK_GRAPH }, (stepId) => {
        const email = starter?.emails[stepId];
        return Promise.resolve(email ? { design: email.design, source: { type: 'STARTER', id: starter.key } } : null);
      }),
    );
  }

  /** The draft with its own copy of every email. It starts with no history and is never on. */
  copy(m: Membership, automationId: string, key: string | undefined, { expectedRevision }: CopyAutomationInput) {
    const { publicationId } = m;
    const request = { automationId: automationId.toLowerCase(), expectedRevision };
    return runCommand(this.prisma, m, { operation: 'COPY', key, request }, async (tx) => {
      const from = await this.lock(tx, publicationId, automationId, expectedRevision);
      const graph = graphOf(from);
      const revisionIds = new Map(emailSteps(graph).map((step) => [step.id, step.emailRevisionId]));
      const copies = await tx.automation.findMany({
        where: { publicationId, deletedAt: null, name: { startsWith: 'Copy of ', mode: 'insensitive' } },
        select: { name: true },
      });
      const state = from.firstActivatedAt ? 'OFF' : 'DRAFT';
      return this.createWith(tx, m, { name: copyName(from.name, copies), state, graph }, async (stepId) => {
        const id = revisionIds.get(stepId);
        if (!id) return null;
        const { design } = await tx.automationEmailRevision.findFirstOrThrow({
          where: { id, publicationId, automationId: from.id, stepId },
          select: { design: true },
        });
        return { design: design as unknown as NewsletterDesign, source: { type: 'AUTOMATION_EMAIL', id } };
      });
    });
  }

  rename(m: Membership, automationId: string, { expectedRevision, name }: RenameAutomationInput) {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, m.publicationId, automationId, expectedRevision);
      return this.view(tx, m.publicationId, await this.update(tx, m, row.id, { name }));
    });
  }

  saveDraft(m: Membership, automationId: string, input: SaveDraftInput) {
    const { graph, issues } = validateDraftWorkflow(input.graph);
    if (!graph) throw invalid('invalid_workflow', issues, 'graph');
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, m.publicationId, automationId, input.expectedRevision);
      await this.checkEmailRevisions(tx, m.publicationId, row.id, graph);
      return this.view(tx, m.publicationId, await this.update(tx, m, row.id, { draftGraph: json(graph) }));
    });
  }

  async getEmail(publicationId: string, automationId: string, stepId: string) {
    const row = await this.find(this.prisma, publicationId, automationId);
    const { emailRevisionId } = requireEmailStep(row, stepId);
    const email = emailRevisionId && (await this.savedEmail(this.prisma, publicationId, row.id, emailRevisionId));
    return emailView(stepId, row.revision, email || null);
  }

  saveEmail(m: Membership, automationId: string, stepId: string, input: SaveEmailInput) {
    return this.replaceEmail(m, automationId, stepId, input.expectedRevision, async (tx, row, emailRevisionId) => {
      if (input.design !== undefined) return { design: input.design, source: null };
      if (!emailRevisionId)
        throw apiError(422, 'email_required', 'Save the email content before its subject and preview text');
      const saved = await this.savedEmail(tx, m.publicationId, row.id, emailRevisionId);
      const design = saved.design as unknown as NewsletterDesign;
      const props = {
        ...design.email.root.props,
        ...(input.subject !== undefined && { subject: input.subject }),
        ...(input.preheader !== undefined && { preheader: input.preheader }),
      };
      return {
        design: { ...design, email: { ...design.email, root: { ...design.email.root, props } } },
        source: saved.source as Source | null,
      };
    });
  }

  async copyEmail(m: Membership, automationId: string, stepId: string, { expectedRevision, source }: CopyEmailInput) {
    const design = await this.sources.load(m.publicationId, source);
    return this.replaceEmail(m, automationId, stepId, expectedRevision, () => Promise.resolve({ design, source }));
  }

  /** Adds an email revision and points the step at it, as one change of the automation. */
  private replaceEmail(
    m: Membership,
    automationId: string,
    stepId: string,
    expectedRevision: number,
    content: (tx: Tx, row: Row, emailRevisionId: string | null) => Promise<{ design: unknown; source: Source | null }>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, m.publicationId, automationId, expectedRevision);
      const { emailRevisionId } = requireEmailStep(row, stepId);
      const { design: input, source } = await content(tx, row, emailRevisionId);
      const { valid, design, issues } = validateEmailDesignDraft(input, stepId);
      if (!valid || !design) throw invalid('invalid_email', issues, 'design');
      const email = await this.addRevision(tx, m, row.id, stepId, { design, source });
      const graph = withRevisions(graphOf(row), new Map([[stepId, email.id]]));
      const updated = await this.update(tx, m, row.id, { draftGraph: json(graph) });
      return emailView(stepId, updated.revision, email);
    });
  }

  private async createWith(
    tx: Tx,
    m: Membership,
    { name, state, graph }: { name: string; state: AutomationState; graph: WorkflowGraph },
    emailFor: (stepId: string) => Promise<EmailContent | null>,
  ) {
    const { id } = await tx.automation.create({
      data: { publicationId: m.publicationId, name, state, draftGraph: json(graph), createdById: m.userId, updatedById: m.userId },
      select: { id: true },
    });
    const ids = new Map<string, string | null>();
    for (const step of emailSteps(graph)) {
      const email = await emailFor(step.id);
      ids.set(step.id, email && (await this.addRevision(tx, m, id, step.id, email)).id);
    }
    const row = await tx.automation.update({
      where: { id },
      data: { draftGraph: json(withRevisions(graph, ids)) },
      select: SELECT,
    });
    return this.view(tx, m.publicationId, row);
  }

  /** Call it with the automation locked or just created, so the numbers can't clash. */
  private async addRevision(tx: Tx, m: Membership, automationId: string, stepId: string, { design, source }: EmailContent) {
    const last = await tx.automationEmailRevision.aggregate({ where: { automationId, stepId }, _max: { revision: true } });
    const { subject, preheader } = design.email.root.props;
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    return tx.automationEmailRevision.create({
      data: {
        publicationId: m.publicationId,
        automationId,
        stepId,
        revision: (last._max.revision ?? 0) + 1,
        design: json(design),
        subject: text(subject),
        preheader: text(preheader),
        source: source ?? Prisma.DbNull,
        createdById: m.userId,
      },
      select: { ...REVISION_SELECT, design: true },
    });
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

  /** Locks the automation and refuses an edit that was based on an older revision. */
  private async lock(tx: Tx, publicationId: string, id: string, expectedRevision: number) {
    await tx.$queryRaw`SELECT id FROM automations WHERE publication_id = ${publicationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const row = await this.find(tx, publicationId, id);
    if (row.revision !== expectedRevision)
      throw apiError(
        409,
        'version_conflict',
        'This automation changed since you opened it. Your changes were not saved.',
        undefined,
        { currentRevision: row.revision },
      );
    return row;
  }

  private async view(db: Tx, publicationId: string, row: Row) {
    const graph = graphOf(row);
    const { timezone } = await db.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { timezone: true },
    });
    const ids = emailSteps(graph).flatMap((step) => step.emailRevisionId ?? []);
    const emails = await db.automationEmailRevision.findMany({
      where: { publicationId, automationId: row.id, id: { in: ids } },
      select: REVISION_SELECT,
    });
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
      liveVersion: null, // publishing isn't built yet, so all of the draft is unpublished
      hasUnpublishedChanges: true,
      attentionReason: null,
      allowedCommands: ['RENAME', 'SAVE_DRAFT', 'SAVE_EMAIL', 'COPY_EMAIL', 'COPY'],
      metrics: { inside: null, completed: null, unavailableReason: NOT_MEASURED },
      firstActivatedAt: row.firstActivatedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
