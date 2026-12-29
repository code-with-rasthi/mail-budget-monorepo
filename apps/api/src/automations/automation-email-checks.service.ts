import { Injectable, Logger } from '@nestjs/common';
import { eligibleLink } from '../email/email-events.service.js';
import { RenderError } from '../email/newsletter-renderer.js';
import { PublicationMailService } from '../email/publication-mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { renderInputs } from './automation-readiness.service.js';
import { misusesUnsubscribeUrl, normalizePlaceholders, sendableEmail, UNSUBSCRIBE_URL, visibleStart } from './email-placeholders.js';
import type { StepLink } from './workflow-links.service.js';
import {
  decodeEntities,
  validateEmailDesign,
  visiblePlainText,
  visibleRichText,
  workflowIssue,
  type EmailLinkCheck,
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
    private readonly mail: PublicationMailService,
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
    const links = classifyStepLinks(content.linkChecks, stepId);
    const issues = [
      ...content.issues,
      ...content.linkChecks.flatMap((link) => {
        const path = `blocks.${link.blockId}`;
        if (content.issues.some((i) => i.path.includes(`${path}.`))) return [];
        if (leadsNowhere(link)) return invalidLink(stepId, path);
        if (link.url.trim() !== UNSUBSCRIBE_URL && normalizePlaceholders(link.url).includes(UNSUBSCRIBE_URL)) return misusedLink(stepId, path);
        // The renderer completes these with the dashboard's address, not the website's.
        return isRelative(link.url) && link.status !== 'unsafe'
          ? workflowIssue('relative_link', 'Use the full address of this link, starting with https://', stepId, path)
          : [];
      }),
    ];
    // It has to be corrected and checked again anyway.
    if (issues.length) return { issues, links, clickable: null };

    const failed = (code: string, message: string) => ({ issues: [workflowIssue(code, message, stepId)], links, clickable: null });
    const unavailable = () => failed('render_unavailable', 'We couldn’t build this email. Please try again in a minute.');
    try {
      const rendered = await this.inTurn(() => (renderer.down ? null : this.mail.render({ subject, design }, publication)));
      if (!rendered) return unavailable();
      const { html } = sendableEmail(rendered);
      const visible = html.slice(visibleStart(html));
      // Before and after, because without its placeholder https://{{company}}/about leads to a host called "about".
      const allLead = [...anchors(rendered.html), ...anchors(visible)].every(({ href }) => hasDestination(href));
      return {
        issues: [
          ...legalIssues(html, stepId, publication.mailingAddress),
          ...(allLead ? [] : [invalidLink(stepId, 'email.content')]),
          ...(misusesUnsubscribeUrl(rendered) ? [misusedLink(stepId, 'email.content')] : []),
        ],
        links,
        clickable: clickableLinks(visible),
      };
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

/** What the law wants in every email, looked for in what readers see of a sendable email. */
export function legalIssues(html: string, stepId: string, mailingAddress: string | null) {
  const visible = html.slice(visibleStart(html));
  const issues: WorkflowIssue[] = [];
  const address = visiblePlainText(mailingAddress ?? ''); // without one, the publication has the issue
  // Without what stands in for a name: readers with a name don't see that. A letter keeps words apart.
  const forEveryone = visible.replace(/\{\{first_name(?:\|[^{}]*)?\}\}/g, 'ʬ');
  if (address && !hasWholeAddress(visibleRichText(forEveryone), address))
    issues.push(workflowIssue('address_not_in_email', 'Add the Mailing address block or a Footer to this email', stepId, 'email.content'));
  if (!anchors(visible).some(({ href, label }) => href === UNSUBSCRIBE_URL && visibleRichText(label)))
    issues.push(workflowIssue('unsubscribe_link_missing', 'Add an Unsubscribe link to this email', stepId, 'email.content'));
  return issues;
}

/** Not as a part of another address: 1 Main St is not in 11 Main St, 2/1 Main St or 1 Main Street. */
function hasWholeAddress(text: string, address: string) {
  const literal = address.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const word = '[\\p{L}\\p{M}\\p{N}]';
  const joined = `[/\\p{Pd}'’]`;
  return new RegExp(
    `(?<!${word}|${word}${joined}|\\p{N}\\.)${literal}(?!${word}|${joined}${word}|\\.\\p{N})`,
    'u',
  ).test(text);
}

const isRelative = (url: string) => /^[/#]/.test(url);
const leadsNowhere = (link: EmailLinkCheck) =>
  !['blank', 'unsafe'].includes(link.status) && !isRelative(link.url) && !hasDestination(link.url);
const classifyStepLinks = (linkChecks: EmailLinkCheck[], stepId: string): StepLink[] =>
  linkChecks.map((link) => ({ ...link, ...(leadsNowhere(link) ? { status: 'unsafe' as const } : {}), stepId }));

/** Extracts links from one saved email design without rendering or network I/O. */
export function linksFromDesign(design: unknown, stepId: string): StepLink[] {
  return classifyStepLinks(validateEmailDesign(design, stepId).linkChecks, stepId);
}

const invalidLink = (stepId: string, path: string) =>
  workflowIssue('invalid_link', 'Enter the full address of this link. A placeholder can’t be the website or the email address.', stepId, path);

const misusedLink = (stepId: string, path: string) =>
  workflowIssue('unsubscribe_link_misused', 'Remove {{unsubscribe_url}} here. It is each reader’s own address, so only the Unsubscribe link can have it.', stepId, path);

/** Whether a link has a website or an email address to go to that doesn't depend on a placeholder. */
function hasDestination(url: string) {
  if (url === UNSUBSCRIBE_URL || /^tel:/i.test(url)) return true;
  const recipient = /^mailto:([^?]*)/i.exec(url)?.[1];
  if (recipient !== undefined) return !/[{}]|%7[bd]/i.test(recipient);
  return URL.canParse(url) && !!new URL(url).hostname && !/[{}]/.test(new URL(url).hostname);
}

/** The links of a rendered email with what is inside them. Like in a browser, a link ends where the next one starts. */
const anchors = (html: string) =>
  [...html.matchAll(/(<td data-email-masthead="photo"[^>]*>)?<a\b[^>]*\shref="([^"]*)"[^>]*>((?:(?!<\/?(?:a|td)\b)[\s\S])*)/g)].map(
    ([, photo, href, label]) => ({ href: decodeEntities(href), label, overPhoto: !!photo }),
  );

const hasPicture = (label: string) =>
  [...label.matchAll(/<img\b[^>]*\ssrc="([^"]*)"/g)].some(([, src]) => hasDestination(decodeEntities(src)));

/** As the event consumer records a click on them, without those that show nothing to click. */
const clickableLinks = (visible: string) =>
  anchors(visible).flatMap(({ href, label, overPhoto }) =>
    overPhoto || hasPicture(label) || visibleRichText(label) ? (eligibleLink(href) ?? []) : [],
  );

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
