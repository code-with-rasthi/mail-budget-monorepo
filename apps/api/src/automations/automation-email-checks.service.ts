import { Injectable, Logger } from '@nestjs/common';
import { AssetsService } from '../assets/assets.service.js';
import { EmailConfig } from '../email/email.config.js';
import { eligibleLink } from '../email/email-events.service.js';
import { NewsletterRenderer, RenderError } from '../email/newsletter-renderer.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { renderInputs } from './automation-readiness.service.js';
import { sendableEmail, visibleStart } from './email-placeholders.js';
import type { StepLink } from './workflow-links.service.js';
import {
  decodeEntities,
  validateEmailDesign,
  visiblePlainText,
  visibleRichText,
  workflowIssue,
  type WorkflowIssue,
} from './workflow-validation.js';
import type { WorkflowGraph } from './workflow.schemas.js';

/** Emails rendered at the same time in this process, whoever asked for them. */
const MAX_RENDERS = 5;
/** Designs of one request in memory at the same time. */
const DESIGN_BATCH = 5;

type RenderInputs = Awaited<ReturnType<typeof renderInputs>>;
type CheckedEmail = {
  issues: WorkflowIssue[];
  links: StepLink[];
  /** The links whose clicks are recorded; null when the email wasn't rendered. */
  clickable: string[] | null;
};

/** The content of an automation's emails: what each document holds and what readers will see. */
@Injectable()
export class AutomationEmailChecksService {
  private readonly logger = new Logger(AutomationEmailChecksService.name);
  private rendering = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: EmailConfig,
    private readonly renderer: NewsletterRenderer,
    private readonly assets: AssetsService,
  ) {}

  /** Checks the given revisions in order. Once the renderer doesn't answer, the rest isn't tried. */
  async check(graph: WorkflowGraph, revisionIds: string[], publication: RenderInputs) {
    const renderer = { down: false };
    const emails = new Map<string, CheckedEmail>();
    for (let i = 0; i < revisionIds.length; i += DESIGN_BATCH) {
      const rows = await this.prisma.automationEmailRevision.findMany({
        where: { id: { in: revisionIds.slice(i, i + DESIGN_BATCH) } },
        select: { stepId: true, subject: true, design: true },
      });
      await Promise.all(rows.map(async (row) => emails.set(row.stepId, await this.checkEmail(row, publication, renderer))));
    }
    const inOrder = graph.steps.flatMap((step) => emails.get(step.id) ?? []);
    return {
      issues: [...inOrder.flatMap((email) => email.issues), ...clickIssues(graph, emails)],
      links: inOrder.flatMap((email) => email.links),
    };
  }

  private async checkEmail(
    { stepId, subject, design }: { stepId: string; subject: string; design: unknown },
    publication: RenderInputs,
    renderer: { down: boolean },
  ): Promise<CheckedEmail> {
    const content = validateEmailDesign(design, stepId);
    const links = content.linkChecks.map((link) => ({ ...link, stepId }));
    const issues = [
      ...content.issues,
      ...links.flatMap((link) => {
        const path = `blocks.${link.blockId}`;
        // The renderer completes these with the dashboard's address, not the website's.
        return /^[/#]/.test(link.url) && link.status !== 'unsafe' && !content.issues.some((i) => i.path.includes(`${path}.`))
          ? workflowIssue('relative_link', 'Use the full address of this link, starting with https://', stepId, path)
          : [];
      }),
    ];
    // It has to be corrected and checked again anyway.
    if (issues.length) return { issues, links, clickable: null };

    const failed = (code: string, message: string) => ({ issues: [workflowIssue(code, message, stepId)], links, clickable: null });
    const unavailable = () => failed('render_unavailable', 'We couldn’t build this email. Please try again in a minute.');
    try {
      const rendered = await this.inTurn(() =>
        renderer.down
          ? null
          : this.renderer.renderWelcome({
              welcome: { subject, body: '', design },
              publication: {
                name: publication.name,
                logoUrl: publication.logoKey ? this.assets.urlFor(publication.logoKey) : null,
                mailingAddress: publication.mailingAddress,
              },
              baseUrl: this.mail.webOrigin,
            }),
      );
      if (!rendered) return unavailable();
      const { html } = sendableEmail(rendered);
      const visible = html.slice(visibleStart(html));
      return { issues: legalIssues(visible, stepId, publication.mailingAddress), links, clickable: clickableLinks(visible) };
    } catch (err) {
      if (err instanceof RenderError) return failed('cannot_render', err.message);
      renderer.down = true;
      this.logger.error(`Rendering failed: ${String(err)}`);
      return unavailable();
    }
  }

  private async inTurn<T>(work: () => Promise<T> | T): Promise<T> {
    if (this.rendering < MAX_RENDERS) this.rendering += 1;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // takes over this place
      else this.rendering -= 1;
    }
  }
}

/** What the law wants in every email, looked for in what readers see. */
function legalIssues(visible: string, stepId: string, mailingAddress: string | null) {
  const issues: WorkflowIssue[] = [];
  if (mailingAddress && !visibleRichText(visible).includes(visiblePlainText(mailingAddress)))
    issues.push(workflowIssue('address_not_in_email', 'Add the Mailing address block or a Footer to this email', stepId, 'email.content'));
  const links = [...visible.matchAll(/<a\b[^>]*\shref="\{\{unsubscribe_url\}\}"[^>]*>([\s\S]*?)<\/a>/g)];
  if (!links.some(([, label]) => visibleRichText(label)))
    issues.push(workflowIssue('unsubscribe_link_missing', 'Add an Unsubscribe link to this email', stepId, 'email.content'));
  return issues;
}

/** As the event consumer records a click on them. */
const clickableLinks = (visible: string) =>
  [...visible.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].flatMap(([, href]) => eligibleLink(decodeEntities(href)) ?? []);

/** A check for clicks that no click on the email could ever answer. */
function clickIssues(graph: WorkflowGraph, emails: ReadonlyMap<string, CheckedEmail>) {
  return graph.steps.flatMap((step, index) => {
    if (step.type !== 'CHECK' || step.rule.type !== 'CLICKED' || !step.rule.emailStepId) return [];
    const links = emails.get(step.rule.emailStepId)?.clickable;
    if (!links) return [];
    if (!links.length)
      return workflowIssue('check_email_without_links', 'This email has no link to click. Add one, or choose another email.', step.id, `steps.${index}.rule.emailStepId`);
    // A link with the reader's name in it is a different one for everybody.
    const url = step.rule.linkUrl && eligibleLink(step.rule.linkUrl);
    return url && !links.some((link) => link === url && !link.includes('{{'))
      ? workflowIssue('check_link_not_in_email', 'This link is not in the email. Choose one that is.', step.id, `steps.${index}.rule.linkUrl`)
      : [];
  });
}
