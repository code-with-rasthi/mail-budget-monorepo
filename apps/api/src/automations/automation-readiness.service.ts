import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { EmailConfig, receivesEmailEvents } from '../email/email.config.js';
import { SenderDomainsService } from '../email/sender-domains.service.js';
import { websiteDomain } from '../email/site-address.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import { isFormConfirmationReady } from './automation-form-trigger.js';
import { ENABLED_TRIGGERS } from './automations.service.js';
import { WorkflowLinksService, type StepLink } from './workflow-links.service.js';
import { WorkflowReferencesService } from './workflow-references.service.js';
import { validateTriggerAvailability, visiblePlainText, workflowIssue, type WorkflowIssue } from './workflow-validation.js';
import type { TriggerType, WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const address = z.email();

/** What the emails are rendered with besides their own content, and a hash of it. */
export async function renderInputs(tx: Tx, publicationId: string) {
  const { name, slug, domains, logo, emailSettings } = await tx.publication.findUniqueOrThrow({
    where: { id: publicationId },
    select: {
      name: true,
      slug: true,
      domains: websiteDomain,
      logo: { select: { storageKey: true } },
      emailSettings: { select: { mailingAddress: true } },
    },
  });
  const inputs = { name, slug, domains, logoKey: logo?.storageKey ?? null, mailingAddress: emailSettings?.mailingAddress?.trim() || null };
  return { ...inputs, digest: createHash('sha256').update(JSON.stringify(inputs)).digest('hex') };
}

/**
 * Everything an automation needs that can change without its draft changing: references,
 * trigger, own pages, tracking, sender, address and plan. It only reads the database, so
 * activation calls it again inside its transaction. `links` come from email revisions,
 * which never change, and may be read before that.
 */
@Injectable()
export class AutomationReadinessService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly mail: EmailConfig,
    private readonly references: WorkflowReferencesService,
    private readonly links: WorkflowLinksService,
    private readonly senders: SenderDomainsService,
    private readonly plans: PublinnPlansService,
    @Inject(ENABLED_TRIGGERS) private readonly enabledTriggers: ReadonlySet<TriggerType>,
  ) {}

  async check(tx: Tx, publicationId: string, graph: WorkflowGraph, links: StepLink[]) {
    const linkChecks = await this.links.check(tx, publicationId, links);
    const settings = await tx.emailSettings.findUnique({
      where: { publicationId },
      select: { mailingAddress: true, trackOpens: true, trackClicks: true },
    });
    const issues = [
      ...(await this.references.validateTenantReferences(publicationId, graph, tx)),
      ...validateTriggerAvailability(graph.trigger, {
        formConfirmationEnabled: isFormConfirmationReady(this.config),
        enabledTriggers: this.enabledTriggers,
      }),
      ...this.trackingIssues(graph, settings),
      ...(graph.steps.some((step) => step.type === 'EMAIL')
        ? await this.sendingIssues(tx, publicationId, settings?.mailingAddress)
        : []),
      ...linkChecks
        .filter((link) => link.internal === 'missing')
        .map((link) =>
          workflowIssue('internal_link_not_found', 'This link doesn’t open a page on your website', link.stepId, `blocks.${link.blockId}`),
        ),
    ];
    return { issues, linkChecks };
  }

  get recordsEvents() {
    return receivesEmailEvents(this.config);
  }

  /** Triggers and checks for opens or clicks can't work when those events aren't recorded. No settings: both are on. */
  private trackingIssues(graph: WorkflowGraph, settings: { trackOpens: boolean; trackClicks: boolean } | null) {
    const issues: WorkflowIssue[] = [];
    const trigger = graph.trigger.type;
    if (trigger === 'LINK_CLICKED' || trigger === 'QUIET' || trigger === 'FREE_OPEN_THRESHOLD') {
      if (!this.recordsEvents) {
        issues.push(workflowIssue('tracking_unavailable', 'This server can’t record opens and clicks yet', null, 'trigger'));
      } else if (trigger === 'LINK_CLICKED' && settings?.trackClicks === false) {
        issues.push(workflowIssue('click_tracking_off', 'Turn on click tracking to start when a reader clicks a link', null, 'trigger'));
      } else if (trigger === 'QUIET' && settings?.trackOpens === false) {
        issues.push(workflowIssue('open_tracking_off', 'Turn on open tracking to find quiet readers', null, 'trigger'));
      } else if (trigger === 'FREE_OPEN_THRESHOLD' && settings?.trackOpens === false) {
        issues.push(workflowIssue('open_tracking_off', 'Turn on open tracking to count when free readers open emails', null, 'trigger'));
      }
    }
    for (const [index, step] of graph.steps.entries()) {
      if (step.type !== 'CHECK' || (step.rule.type !== 'OPENED' && step.rule.type !== 'CLICKED')) continue;
      const path = `steps.${index}.rule`;
      if (!this.recordsEvents) issues.push(workflowIssue('tracking_unavailable', 'This server can’t record opens and clicks yet', step.id, path));
      else if (step.rule.type === 'OPENED' && settings?.trackOpens === false)
        issues.push(workflowIssue('open_tracking_off', 'Turn on open tracking to check who opened an email', step.id, path));
      else if (step.rule.type === 'CLICKED' && settings?.trackClicks === false)
        issues.push(workflowIssue('click_tracking_off', 'Turn on click tracking to check who clicked a link', step.id, path));
    }
    return issues;
  }

  /** Why the publication can't send now. The codes are also the reasons emails are held for. */
  async sendingIssues(tx: Tx, publicationId: string, mailingAddress?: string | null) {
    const issues: WorkflowIssue[] = [];
    if (this.mail.mode === 'off') issues.push(workflowIssue('email_unavailable', 'Email sending is not configured on this server'));
    const sender = await this.senders.senderFor(publicationId, tx);
    if (!sender.name.trim() || !address.safeParse(sender.address).success)
      issues.push(workflowIssue('sender_required', 'Set a sender name and address in the email settings'));
    if (!visiblePlainText(mailingAddress ?? ''))
      issues.push(workflowIssue('mailing_address_required', 'Add your mailing address. The law requires it in every email.'));
    const paused = await this.plans.emailsPaused(publicationId, tx);
    if (paused) issues.push(workflowIssue('emails_paused', paused));
    return issues;
  }
}
