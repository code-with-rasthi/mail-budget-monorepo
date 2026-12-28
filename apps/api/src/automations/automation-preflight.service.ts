import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Membership } from '../access/access.decorators.js';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { EmailConfig } from '../email/email.config.js';
import { NewsletterRenderer, RenderError } from '../email/newsletter-renderer.js';
import { SenderDomainsService } from '../email/sender-domains.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import { estimatedMonthlySignups, lookbackStart } from './automation-audience.js';
import { audienceSnapshot, CONFIRMATION_MINUTES } from './automation-confirmations.js';
import type { PreflightInput } from './automation-drafts.schemas.js';
import { AutomationDraftsService, requireRevision } from './automation-drafts.service.js';
import type { Provenance } from './automation-email-sources.service.js';
import { ENABLED_TRIGGERS } from './automations.service.js';
import { WorkflowLinksService } from './workflow-links.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';
import { deriveWorkflowSchedule } from './workflow-schedule.js';
import {
  validateEmailDesign,
  validatePublishWorkflow,
  validateTriggerAvailability,
  type WorkflowIssue,
} from './workflow-validation.js';
import type { TriggerType, WorkflowGraph } from './workflow.schemas.js';

type Email = Awaited<ReturnType<AutomationDraftsService['forPreflight']>>['emails'][number];

const MINUTE_MS = 60_000;
/** Emails rendered at the same time. */
const RENDER_BATCH = 5;
const address = z.email();

const issue = (code: string, message: string, stepId: string | null = null, path = ''): WorkflowIssue => ({
  code, stepId, path, message,
});

/**
 * Email steps that a reader who isn't known to pay can reach. Someone is known to pay when
 * paying started the automation, or right after a check for it; after a wait it may have ended.
 */
export function stepsForFreeReaders(graph: WorkflowGraph): Set<string> {
  const byId = new Map(graph.steps.map((step) => [step.id, step]));
  const found = new Set<string>();
  const seen = new Set<string>();
  const todo: [string | null, boolean][] = [[graph.first, graph.trigger.type === 'STARTS_PAYING']];
  while (todo.length) {
    const [id, paid] = todo.pop()!;
    const step = id && byId.get(id);
    if (!step || seen.has(`${id} ${paid}`)) continue;
    seen.add(`${id} ${paid}`);
    if (step.type === 'CHECK') {
      const isPaid = step.rule.type === 'PAID';
      todo.push([step.yes, paid || isPaid], [step.no, paid && !isPaid]);
    } else if (step.type !== 'END') {
      if (step.type === 'EMAIL' && !paid) found.add(step.id);
      todo.push([step.next, paid && step.type !== 'WAIT']);
    }
  }
  return found;
}

/**
 * Checks everything an automation needs before it can be turned on, and what turning it on
 * would do. It changes nothing but its own confirmations and sends nothing.
 */
@Injectable()
export class AutomationPreflightService {
  private readonly logger = new Logger(AutomationPreflightService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: EmailConfig,
    private readonly drafts: AutomationDraftsService,
    private readonly references: WorkflowReferencesService,
    private readonly links: WorkflowLinksService,
    private readonly renderer: NewsletterRenderer,
    private readonly senders: SenderDomainsService,
    private readonly plans: PublinnPlansService,
    private readonly assets: AssetsService,
    @Inject(ENABLED_TRIGGERS) private readonly enabledTriggers: ReadonlySet<TriggerType>,
  ) {}

  async preflight(m: Membership, automationId: string, { expectedRevision, intent }: PreflightInput) {
    const { publicationId } = m;
    const { row, graph, emails } = await this.drafts.forPreflight(publicationId, automationId, expectedRevision);
    if (intent !== 'ACTIVATE')
      throw apiError(422, 'intent_unavailable', 'Changing an automation that is on is not available yet');
    if (row.state === 'ON') throw apiError(409, 'already_on', 'This automation is already on');

    const publication = await this.publication(publicationId);
    const content = emails.map((email) => ({ ...validateEmailDesign(email.design, email.stepId), stepId: email.stepId }));
    const linkChecks = await this.links.check(
      publicationId,
      content.flatMap((email) => email.linkChecks.map((link) => ({ ...link, stepId: email.stepId }))),
    );
    const contentIssues = content.flatMap((email) => email.issues);
    const issues = [
      ...validatePublishWorkflow(graph).issues,
      ...(await this.references.validateTenantReferences(publicationId, graph)),
      ...validateTriggerAvailability(graph.trigger, {
        formConfirmationEnabled: this.config.get('AUTOMATIONS_FORM_CONFIRMATION_ENABLED', { infer: true }),
        enabledTriggers: this.enabledTriggers,
      }),
      ...trackingIssues(graph, publication.emailSettings),
      ...contentIssues,
      ...linkChecks.flatMap((link) => {
        const path = `blocks.${link.blockId}`;
        // The renderer completes these with the dashboard's address, not the website's.
        if (/^[/#]/.test(link.url) && link.syntax === 'valid' && !contentIssues.some((i) => i.stepId === link.stepId && i.path.includes(`${path}.`)))
          return issue('relative_link', 'Use the full address of this link, starting with https://', link.stepId, path);
        return link.internal === 'missing'
          ? issue('internal_link_not_found', 'This link leads to a page that is not on your website', link.stepId, path)
          : [];
      }),
      ...(graph.steps.some((step) => step.type === 'EMAIL') ? await this.sendingIssues(publicationId, publication) : []),
      ...(await this.renderIssues(emails, publication)),
    ];
    const forFree = stepsForFreeReaders(graph);
    const warnings = emails
      .filter(({ stepId, source }) => {
        const { variant, paidPost } = (source ?? {}) as Partial<Provenance>;
        return variant === 'FULL' && paidPost && forFree.has(stepId);
      })
      .map(({ stepId }) =>
        issue('paid_content_for_free_readers', 'This email was copied from a paid post and can reach readers who don’t pay', stepId),
      );

    await this.prisma.automationConfirmation.deleteMany({ where: { publicationId, automationId, expiresAt: { lte: new Date() } } });
    return {
      revision: row.revision,
      intent,
      ready: issues.length === 0,
      issues,
      warnings,
      emailCount: deriveWorkflowSchedule(graph, { publicationTimezone: publication.timezone }).emailCount,
      linkChecks,
      ...(await this.confirm(m, automationId, { expectedRevision, intent }, graph, issues.length === 0)),
    };
  }

  /** The numbers, and the confirmation of exactly those numbers, from one view of the database. */
  private confirm(m: Membership, automationId: string, { expectedRevision, intent }: PreflightInput, graph: WorkflowGraph, ready: boolean) {
    const { publicationId } = m;
    return this.prisma.$transaction(
      async (tx) => {
        const row = await tx.automation.findFirst({
          where: { id: automationId, publicationId, deletedAt: null },
          select: { revision: true },
        });
        if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
        requireRevision(row, expectedRevision, 'Load it again to check it.'); // changed during the checks

        const checkedAt = new Date();
        const since = lookbackStart(checkedAt);
        const { welcomeEnabled, welcomeRevision, queued, recent } = await audienceSnapshot(tx, publicationId, graph, since);
        const signup = graph.trigger.type === 'SIGNUP';
        const estimate = recent
          ? await estimatedMonthlySignups(tx, publicationId, graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null, checkedAt)
          : { value: null, unavailableReason: signup ? ('audience_incomplete' as const) : ('not_a_signup_automation' as const) };

        const confirmation = ready
          ? await tx.automationConfirmation.create({
              data: {
                publicationId, automationId, actorId: m.userId, intent, revision: expectedRevision,
                welcomeEnabled, welcomeRevision,
                queuedCount: queued.count, queuedDigest: queued.digest,
                eligibleCount: recent?.eligible, alreadyWelcomedCount: recent?.alreadyWelcomed, eligibleDigest: recent?.digest,
                lookbackStart: since, checkedAt,
                expiresAt: new Date(checkedAt.getTime() + CONFIRMATION_MINUTES * MINUTE_MS),
              },
              select: { id: true, expiresAt: true },
            })
          : null;
        return {
          affectedReaders: {
            future: 0,
            last30Days: recent?.eligible ?? null,
            last30DaysNotWelcomed: recent && recent.eligible - recent.alreadyWelcomed,
          },
          estimatedMonthly: estimate.value,
          estimatedMonthlyUnavailableReason: estimate.unavailableReason,
          eligibleRecent: recent?.eligible ?? null,
          alreadyWelcomed: recent?.alreadyWelcomed ?? null,
          conflicts: {
            welcomeEmail:
              signup && welcomeEnabled
                ? {
                    choices: ['REPLACE', 'BOTH'] as const,
                    queuedToCancel: queued.count,
                    sending: await tx.welcomeEmail.count({ where: { publicationId, status: 'SENDING' } }),
                  }
                : null,
            // Until automations have live versions, the draft is the only graph to look at.
            otherSignupAutomations: signup
              ? await tx.automation.findMany({
                  where: { publicationId, deletedAt: null, state: 'ON', id: { not: automationId }, draftGraph: { path: ['trigger', 'type'], equals: 'SIGNUP' } },
                  select: { id: true, name: true },
                  orderBy: { id: 'asc' },
                })
              : [],
          },
          checkedAt: checkedAt.toISOString(),
          confirmationId: confirmation?.id ?? null,
          expiresAt: confirmation?.expiresAt.toISOString() ?? null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 },
    );
  }

  publication(publicationId: string) {
    return this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: {
        name: true,
        timezone: true,
        logo: { select: { storageKey: true } },
        emailSettings: { select: { mailingAddress: true, trackOpens: true, trackClicks: true } },
      },
    });
  }

  private async sendingIssues(publicationId: string, { emailSettings }: Publication): Promise<WorkflowIssue[]> {
    const issues: WorkflowIssue[] = [];
    if (this.mail.mode === 'off') issues.push(issue('email_unavailable', 'Email sending is not configured on this server'));
    const sender = await this.senders.senderFor(publicationId);
    if (!sender.name.trim() || !address.safeParse(sender.address).success)
      issues.push(issue('sender_required', 'Set a sender name and address in the email settings'));
    if (!emailSettings?.mailingAddress?.trim())
      issues.push(issue('mailing_address_required', 'Add your mailing address. The law requires it in every email.'));
    const paused = await this.plans.emailsPaused(publicationId);
    if (paused) issues.push(issue('emails_paused', paused));
    return issues;
  }

  /** Every email through the real renderer. When it doesn't answer, the rest isn't tried. */
  private async renderIssues(emails: Email[], publication: Publication): Promise<WorkflowIssue[]> {
    const issues: WorkflowIssue[] = [];
    let down = false;
    const render = async ({ stepId, subject, design }: Email) => {
      try {
        await this.renderer.renderWelcome({
          welcome: { subject, body: '', design },
          publication: {
            name: publication.name,
            logoUrl: publication.logo ? this.assets.urlFor(publication.logo.storageKey) : null,
            mailingAddress: publication.emailSettings?.mailingAddress ?? null,
          },
          baseUrl: this.mail.webOrigin,
        });
      } catch (err) {
        if (err instanceof RenderError) return issue('cannot_render', err.message, stepId);
        down = true;
        this.logger.error(`Rendering failed: ${String(err)}`);
        return renderUnavailable(stepId);
      }
    };
    for (let i = 0; i < emails.length; i += RENDER_BATCH) {
      const batch = emails.slice(i, i + RENDER_BATCH);
      const results = down ? batch.map(({ stepId }) => renderUnavailable(stepId)) : await Promise.all(batch.map(render));
      issues.push(...results.flatMap((result) => result ?? []));
    }
    return issues;
  }
}

type Publication = Awaited<ReturnType<AutomationPreflightService['publication']>>;

const renderUnavailable = (stepId: string) =>
  issue('render_unavailable', 'We couldn’t build this email. Please try again in a minute.', stepId);

/** A check for opens or clicks can't be answered while they aren't tracked. No settings: both are. */
function trackingIssues(graph: WorkflowGraph, settings: { trackOpens: boolean; trackClicks: boolean } | null) {
  return graph.steps.flatMap((step, index) => {
    if (step.type !== 'CHECK') return [];
    const path = `steps.${index}.rule`;
    if (step.rule.type === 'OPENED' && settings?.trackOpens === false)
      return issue('open_tracking_off', 'Turn on open tracking to check who opened an email', step.id, path);
    if (step.rule.type === 'CLICKED' && settings?.trackClicks === false)
      return issue('click_tracking_off', 'Turn on click tracking to check who clicked a link', step.id, path);
    return [];
  });
}
