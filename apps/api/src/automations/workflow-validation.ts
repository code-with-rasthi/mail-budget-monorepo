import { allBlocks, type DocumentSpec, type PuckBlock } from '../documents/puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC, visibleEmailBlocks } from '../documents/post-documents.js';
import { isSafeUrl } from '../documents/safe-url.js';
import { designSchema, saveProblems, type NewsletterDesign } from '../templates/template-design.js';
import { escapeHtml, personalize } from '../email/subscriber-mailer.js';
import { sendableText, wordsOnly } from './email-placeholders.js';
import {
  MAX_NESTED_CHECKS,
  MAX_WORKFLOW_STEPS,
  workflowGraphSchema,
  type TriggerType,
  type WorkflowGraph,
  type WorkflowStep,
  type WorkflowTrigger,
} from './workflow.schemas.js';

export const workflowIssue = (code: string, message: string, stepId: string | null = null, path = ''): WorkflowIssue => ({
  code, stepId, path, message,
});

export interface WorkflowIssue {
  code: string;
  stepId: string | null;
  path: string;
  message: string;
}

export type EmailLinkCheck = { url: string; blockId: string; status: 'unverified' | 'blank' | 'unsafe' | 'internal' };

function successorsOf(step: WorkflowStep): { field: string; target: string }[] {
  if (step.type === 'END') return [];
  if (step.type === 'CHECK') {
    const out: { field: string; target: string }[] = [];
    if (step.yes) out.push({ field: 'yes', target: step.yes });
    if (step.no) out.push({ field: 'no', target: step.no });
    return out;
  }
  return step.next ? [{ field: 'next', target: step.next }] : [];
}

function issuePathToStepId(rawInput: unknown, path: readonly PropertyKey[]): string | null {
  if (path[0] !== 'steps' || typeof path[1] !== 'number') return null;
  const steps = (rawInput as { steps?: unknown[] } | null)?.steps;
  const id = Array.isArray(steps) ? (steps[path[1]] as { id?: unknown } | null)?.id : null;
  return typeof id === 'string' && id.trim() ? id : null;
}

/** Structurally safe draft validation (§4): incomplete refs allowed; unknown steps, unsafe links, dup IDs and oversize rejected. */
export function validateDraftWorkflow(input: unknown) {
  const parsed = workflowGraphSchema.safeParse(input);
  if (!parsed.success) {
    const issues: WorkflowIssue[] = parsed.error.issues.map((issue) => ({
      code:
        issue.path[0] === 'steps' && (issue.path[2] === 'type' || issue.code === 'invalid_union')
          ? 'unsupported_step'
          : 'invalid_workflow_schema',
      stepId: issuePathToStepId(input, issue.path),
      path: issue.path.map(String).join('.'),
      message: issue.message,
    }));
    return { valid: false, graph: null as WorkflowGraph | null, issues };
  }

  const graph = parsed.data;
  const issues: WorkflowIssue[] = [];
  if (graph.steps.length > MAX_WORKFLOW_STEPS) {
    issues.push({
      code: 'too_many_steps',
      stepId: null,
      path: 'steps',
      message: `An automation can have at most ${MAX_WORKFLOW_STEPS} steps`,
    });
  }
  const seen = new Set<string>();
  graph.steps.forEach((step, index) => {
    if (seen.has(step.id)) {
      issues.push({ code: 'duplicate_step_id', stepId: step.id, path: `steps.${index}.id`, message: `Duplicate step id "${step.id}"` });
    } else {
      seen.add(step.id);
    }
  });
  return { valid: issues.length === 0, graph: issues.length === 0 ? graph : null, issues };
}

function reachableWithout(first: string, byId: Map<string, WorkflowStep>, blockedId?: string): Set<string> {
  const visited = new Set<string>();
  if (first === blockedId) return visited;
  const queue = [first];
  visited.add(first);
  while (queue.length) {
    const step = byId.get(queue.shift()!);
    if (!step) continue;
    for (const { target } of successorsOf(step)) {
      if (target === blockedId || visited.has(target) || !byId.has(target)) continue;
      visited.add(target);
      queue.push(target);
    }
  }
  return visited;
}

/** Full graph publish validation (§4): connected, finite, acyclic, unique IDs, defined successors, check dominance, wait bindings & bounds. */
export function validatePublishWorkflow(graph: WorkflowGraph) {
  const issues: WorkflowIssue[] = [];
  const waitBindings = new Map<string, string | null>();
  const add = (code: string, stepId: string | null, path: string, message: string) =>
    issues.push({ code, stepId, path, message });

  const draft = validateDraftWorkflow(graph);
  if (!draft.valid) return { valid: false, issues: draft.issues, waitBindings };

  if (graph.audience.type === 'SEGMENT' && !graph.audience.segmentId) add('segment_required', null, 'audience.segmentId', 'Choose a segment for the audience');
  if (graph.trigger.type === 'SEGMENT_JOINED' && !graph.trigger.segmentId) add('segment_required', null, 'trigger.segmentId', 'Choose a segment to start this automation');
  if (graph.trigger.type === 'FORM_SUBMITTED') {
    if (!graph.trigger.formId) add('form_required', null, 'trigger.formId', 'Choose a live form to start this automation');
    if (!graph.trigger.emailFieldId) add('form_email_field_required', null, 'trigger.emailFieldId', 'Choose the email field on the form');
    if (!graph.trigger.consentFieldId) add('form_consent_field_required', null, 'trigger.consentFieldId', 'Choose the confirmation checkbox field on the form');
  }

  const byId = new Map(graph.steps.map((s) => [s.id, s]));
  const indexById = new Map(graph.steps.map((s, i) => [s.id, i]));

  if (!graph.first || !graph.steps.length) {
    add('empty_workflow', null, 'first', 'Add at least one step before turning on this automation');
    return { valid: false, issues, waitBindings };
  }
  if (!byId.has(graph.first)) {
    add('undefined_step_reference', null, 'first', `Starting step "${graph.first}" does not exist`);
    return { valid: false, issues, waitBindings };
  }

  for (const step of graph.steps) {
    const idx = indexById.get(step.id)!;
    for (const { field, target } of successorsOf(step)) {
      if (!byId.has(target)) add('undefined_step_reference', step.id, `steps.${idx}.${field}`, `Step "${step.id}" points to missing step "${target}"`);
    }
    if (step.type === 'EMAIL' && !step.emailRevisionId) add('email_required', step.id, `steps.${idx}.emailRevisionId`, 'Save the email content before turning on this automation');
    else if (step.type === 'ADD_TAG' && !step.tagId) add('tag_required', step.id, `steps.${idx}.tagId`, 'Choose a tag to add');
    else if (step.type === 'CHECK') {
      if (step.rule.type === 'IN_SEGMENT' && !step.rule.segmentId) add('segment_required', step.id, `steps.${idx}.rule.segmentId`, 'Choose a segment to check');
      else if ((step.rule.type === 'OPENED' || step.rule.type === 'CLICKED') && !step.rule.emailStepId) add('check_email_required', step.id, `steps.${idx}.rule.emailStepId`, 'Choose an earlier email to check');
    }
  }

  const reachable = reachableWithout(graph.first, byId);
  for (const step of graph.steps) {
    if (!reachable.has(step.id)) add('unreachable_step', step.id, `steps.${indexById.get(step.id)!}`, `Step "${step.id}" is not connected to the start of the automation`);
  }
  if (![...reachable].some((id) => ['EMAIL', 'ADD_TAG'].includes(byId.get(id)?.type ?? ''))) {
    add('no_action_steps', null, 'steps', 'Add at least one email or tag step before turning on this automation');
  }

  const color = new Map<string, 0 | 1 | 2>();
  let hasCycle = false;
  const dfsCycle = (id: string) => {
    color.set(id, 1);
    const step = byId.get(id);
    if (step) {
      for (const { field, target } of successorsOf(step)) {
        if (!byId.has(target)) continue;
        const c = color.get(target) ?? 0;
        if (c === 1) {
          hasCycle = true;
          add('cycle_detected', step.id, `steps.${indexById.get(step.id)!}.${field}`, `Step "${step.id}" creates a loop back to "${target}"`);
        } else if (c === 0) dfsCycle(target);
      }
    }
    color.set(id, 2);
  };
  dfsCycle(graph.first);
  for (const step of graph.steps) if ((color.get(step.id) ?? 0) === 0) dfsCycle(step.id);
  if (hasCycle) return { valid: false, issues, waitBindings };

  const incoming = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of reachable) {
    incoming.set(id, []);
    inDegree.set(id, 0);
  }
  for (const id of reachable) {
    const seen = new Set<string>();
    for (const { target } of successorsOf(byId.get(id)!)) {
      if (!reachable.has(target) || seen.has(target)) continue;
      seen.add(target);
      incoming.get(target)!.push(id);
      inDegree.set(target, inDegree.get(target)! + 1);
    }
  }

  const maxChecksBefore = new Map<string, number>();
  const queue = [...inDegree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  queue.forEach((id) => maxChecksBefore.set(id, 0));
  while (queue.length) {
    const id = queue.shift()!;
    const step = byId.get(id)!;
    const depth = (maxChecksBefore.get(id) ?? 0) + (step.type === 'CHECK' ? 1 : 0);
    if (step.type === 'CHECK' && depth > MAX_NESTED_CHECKS) {
      add('too_many_nested_checks', step.id, `steps.${indexById.get(step.id)!}`, `You can nest at most ${MAX_NESTED_CHECKS} checks on one path`);
    }
    const seen = new Set<string>();
    for (const { target } of successorsOf(step)) {
      if (!reachable.has(target) || seen.has(target)) continue;
      seen.add(target);
      maxChecksBefore.set(target, Math.max(maxChecksBefore.get(target) ?? 0, depth));
      const nextDeg = inDegree.get(target)! - 1;
      inDegree.set(target, nextDeg);
      if (nextDeg === 0) queue.push(target);
    }
  }

  const strictlyDominates = (a: string, b: string) => a !== b && !reachableWithout(graph.first!, byId, a).has(b);

  for (const id of reachable) {
    const step = byId.get(id)!;
    if (step.type !== 'CHECK' || (step.rule.type !== 'OPENED' && step.rule.type !== 'CLICKED')) continue;
    const idx = indexById.get(step.id)!;
    const emailStepId = step.rule.emailStepId;
    if (!emailStepId) continue;

    if (byId.get(emailStepId)?.type !== 'EMAIL') {
      add('invalid_check_email', step.id, `steps.${idx}.rule.emailStepId`, `Referenced email step "${emailStepId}" does not exist`);
      continue;
    }
    if (!strictlyDominates(emailStepId, step.id)) {
      add('check_email_not_on_all_paths', step.id, `steps.${idx}.rule.emailStepId`, `Email "${emailStepId}" must occur before this check on every path`);
      continue;
    }

    const explicitWaitId = step.rule.waitStepId ?? null;
    if (explicitWaitId) {
      if (byId.get(explicitWaitId)?.type !== 'WAIT') {
        add('invalid_check_wait', step.id, `steps.${idx}.rule.waitStepId`, `Referenced wait step "${explicitWaitId}" does not exist`);
      } else if (!strictlyDominates(explicitWaitId, step.id) || !strictlyDominates(emailStepId, explicitWaitId)) {
        add('check_wait_not_after_email', step.id, `steps.${idx}.rule.waitStepId`, `Wait "${explicitWaitId}" must occur after email "${emailStepId}" on every path to this check`);
      } else {
        waitBindings.set(step.id, explicitWaitId);
      }
      continue;
    }

    const preds = incoming.get(step.id) ?? [];
    if (preds.length === 1 && byId.get(preds[0])?.type === 'WAIT') {
      if (!strictlyDominates(emailStepId, preds[0])) {
        add('check_wait_not_after_email', step.id, `steps.${idx}.rule.waitStepId`, `Wait "${preds[0]}" must follow email "${emailStepId}"`);
      } else {
        waitBindings.set(step.id, preds[0]);
      }
    } else if (preds.length > 1 && preds.some((p) => byId.get(p)?.type === 'WAIT')) {
      add('ambiguous_check_wait', step.id, `steps.${idx}.rule.waitStepId`, 'Specify which wait window this engagement check uses');
    } else {
      waitBindings.set(step.id, null);
    }
  }

  return { valid: issues.length === 0, issues, waitBindings };
}

/** Enforces capability availability at preflight (Decisions #2 & #7). */
export function validateTriggerAvailability(
  trigger: WorkflowTrigger,
  flags: { formConfirmationEnabled: boolean; enabledTriggers?: ReadonlySet<TriggerType> },
): WorkflowIssue[] {
  if (trigger.type === 'FORM_SUBMITTED' && !flags.formConfirmationEnabled) {
    return [{ code: 'form_identity_unavailable', stepId: null, path: 'trigger', message: 'Form-triggered automations require reader verification, which is not enabled yet.' }];
  }
  if (!flags.enabledTriggers?.has(trigger.type)) {
    return [{ code: 'trigger_unavailable', stepId: null, path: 'trigger', message: `The ${trigger.type} trigger is not available yet.` }];
  }
  return [];
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
    if (e[0] !== '#') return NAMED_ENTITIES[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
  });
}

/** Without characters that show nothing, and with one space for any white space. */
const readable = (text: string) =>
  text.replace(/\p{Default_Ignorable_Code_Point}|(?!\s)\p{Cc}/gu, '').replace(/[\s\u2800]+/g, ' ').trim();

/** The words that a reader without a name gets, so a placeholder's fallback has to be visible too. */
export const visiblePlainText = (text: string) => readable(personalize(sendableText(text), null, false));

/** Tags that start a new line or cell. Any other, such as <strong>, can be in the middle of a word. */
const LAYOUT_BREAK =
  /^<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b/i;

/** The same for saved rich text and for a rendered email. Placeholders are filled in as in the sent HTML. */
export function visibleRichText(html: string) {
  const parts: string[] = [];
  const text = (chunk: string) => {
    if (chunk) parts.push(decodeEntities(personalize(wordsOnly(escapeHtml(decodeEntities(chunk))), null, true)));
  };
  for (let pos = 0; pos < html.length; ) {
    const open = html.indexOf('<', pos);
    if (open === -1) {
      text(html.slice(pos));
      break;
    }
    const close = html.indexOf('>', open + 1);
    if (close === -1) {
      text(html.slice(pos));
      break;
    }
    text(html.slice(pos, open));
    if (LAYOUT_BREAK.test(html.slice(open, close + 1))) parts.push(' ');
    pos = close + 1;
  }
  return readable(parts.join(''));
}

/** Mirrors youtubeId in apps/web/src/puck/website/queries.ts. */
function youtubeId(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const id =
      host === 'youtu.be'
        ? url.pathname.slice(1).split('/')[0]
        : ['youtube.com', 'm.youtube.com', 'youtube-nocookie.com'].includes(host)
          ? url.pathname === '/watch'
            ? url.searchParams.get('v')
            : /^\/(embed|shorts)\//.test(url.pathname)
              ? url.pathname.split('/')[2]
              : null
          : null;
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function* visibleBlocks(blocks: PuckBlock[], spec: DocumentSpec): Generator<PuckBlock> {
  for (const block of blocks) {
    yield block;
    const slots =
      block.type === 'BodyColumns' || block.type === 'EmailColumns'
        ? ['left', 'right', 'third', 'fourth'].slice(
            0,
            ((block.props.columnLayout as { desktop?: number[] } | undefined)?.desktop?.length ?? 2),
          )
        : [...(spec.blocks[block.type]?.slots ?? []), ...(spec.blocks[block.type]?.optionalSlots ?? [])];
    for (const slot of slots) {
      if (Array.isArray(block.props[slot])) yield* visibleBlocks(block.props[slot] as PuckBlock[], spec);
    }
  }
}

function extractAnchorHrefs(html: string): string[] {
  return [...html.matchAll(/<\s*a\b([^>]*)>/gi)].map((m) => {
    const attr = m[1].match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    return decodeEntities(attr?.[1] ?? attr?.[2] ?? attr?.[3] ?? '');
  });
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/** Matches renderer's `emailUrl` (used by EmailButton & EmailImage href): absolute http(s), mailto: or tel:. */
function isAbsoluteEmailLink(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || !isSafeUrl(trimmed)) return false;
  return /^mailto:[^<>"\s]+$/i.test(trimmed) || /^tel:\+?[\d().-]+$/i.test(trimmed) || isHttpUrl(trimmed);
}

function classifyLink(url: string, blockId: string): EmailLinkCheck {
  const trimmed = url.trim();
  if (!trimmed) return { url: '', blockId, status: 'blank' };
  if (!isSafeUrl(trimmed)) return { url: trimmed, blockId, status: 'unsafe' };
  return { url: trimmed, blockId, status: isHttpUrl(trimmed) ? 'unverified' : 'internal' };
}

function inlineHtmlOf(props: Record<string, unknown>): string | null {
  const inline = props.inlineContent;
  return inline && typeof inline === 'object' && typeof (inline as { html?: unknown }).html === 'string'
    ? (inline as { html: string }).html
    : null;
}

function blockHasMeaningfulContent(block: PuckBlock): boolean {
  const p = block.props;
  if (block.type === 'BodyText' || block.type === 'BodyHeading' || block.type === 'BodyList') {
    return typeof p.html === 'string' && visibleRichText(p.html).length > 0;
  }
  if (block.type === 'EmailText' || block.type === 'EmailHeading') {
    const inline = inlineHtmlOf(p);
    return inline !== null ? visibleRichText(inline).length > 0 : typeof p.text === 'string' && visiblePlainText(p.text).length > 0;
  }
  if (block.type === 'BodyButton') return typeof p.label === 'string' && visiblePlainText(p.label).length > 0;
  if (block.type === 'BodyImage' || block.type === 'EmailImage') {
    return typeof p.src === 'string' && p.src.trim().length > 0 && isSafeUrl(p.src, { image: true });
  }
  if (block.type === 'BodyVideo') return typeof p.url === 'string' && youtubeId(p.url) !== null;
  return false;
}

function inspectBlockLinks(
  scope: 'body' | 'email',
  block: PuckBlock,
  stepId: string | null,
  unsafeIssues: WorkflowIssue[],
  publishIssues: WorkflowIssue[],
  linkChecks?: EmailLinkCheck[],
) {
  const p = block.props;
  const reportUnsafe = (field: string, msg = 'Use a safe http(s), relative, mailto: or tel: link') =>
    unsafeIssues.push({ code: 'unsafe_link', stepId, path: `${scope}.blocks.${p.id}.${field}`, message: msg });

  const richHtml =
    block.type === 'BodyText' || block.type === 'BodyHeading' || block.type === 'BodyList'
      ? { html: typeof p.html === 'string' ? p.html : null, field: 'html' }
      : block.type === 'EmailText' || block.type === 'EmailHeading'
        ? { html: inlineHtmlOf(p), field: 'inlineContent.html' }
        : null;
  if (richHtml?.html !== null && richHtml !== null) {
    for (const rawHref of extractAnchorHrefs(richHtml.html)) {
      const check = classifyLink(rawHref, p.id);
      linkChecks?.push(check);
      if (check.status === 'unsafe') reportUnsafe(richHtml.field);
      else if (check.status === 'blank') {
        publishIssues.push({ code: 'blank_link', stepId, path: `${scope}.blocks.${p.id}.${richHtml.field}`, message: 'Add a destination link for every link in this email' });
      }
    }
  }

  if (block.type === 'BodyButton' || block.type === 'EmailButton') {
    const field = block.type === 'BodyButton' ? 'href' : 'style.url';
    const raw = block.type === 'BodyButton' ? p.href : (p.style as Record<string, unknown>).url;
    const value = typeof raw === 'string' ? raw : '';
    const check = classifyLink(value, p.id);
    linkChecks?.push(check);
    if (check.status === 'unsafe') reportUnsafe(field);
    else if (check.status === 'blank') {
      publishIssues.push({ code: 'blank_button_link', stepId, path: `${scope}.blocks.${p.id}.${field}`, message: 'Add a destination link for every button before turning on this automation' });
    } else if (block.type === 'EmailButton' && !isAbsoluteEmailLink(value)) {
      publishIssues.push({ code: 'invalid_email_link', stepId, path: `${scope}.blocks.${p.id}.${field}`, message: 'Enter an absolute http(s), mailto:, or tel: link' });
    }
  } else if ((block.type === 'BodyImage' || block.type === 'EmailImage') && typeof p.href === 'string' && p.href.trim()) {
    const check = classifyLink(p.href, p.id);
    linkChecks?.push(check);
    if (check.status === 'unsafe') reportUnsafe('href');
    else if (block.type === 'EmailImage' && !isAbsoluteEmailLink(p.href)) {
      publishIssues.push({ code: 'invalid_email_link', stepId, path: `${scope}.blocks.${p.id}.href`, message: 'Enter an absolute http(s), mailto:, or tel: link' });
    }
  } else if (block.type === 'EmailSocialLinks' && p.profiles && typeof p.profiles === 'object') {
    for (const [platform, raw] of Object.entries(p.profiles as Record<string, unknown>)) {
      const url = typeof raw === 'string' ? raw.trim() : '';
      if (!url) continue;
      if (!isSafeUrl(url) || !/^https?:\/\/[^\s]+$/i.test(url) || !URL.canParse(url)) {
        reportUnsafe(`profiles.${platform}`, 'Use an http(s) URL for social profile links');
        linkChecks?.push({ url, blockId: p.id, status: 'unsafe' });
      } else {
        linkChecks?.push({ url, blockId: p.id, status: 'unverified' });
      }
    }
  } else if (block.type === 'BodyVideo') {
    const url = typeof p.url === 'string' ? p.url.trim() : '';
    const thumb = typeof p.thumbnail === 'string' ? p.thumbnail.trim() : '';
    if (thumb && !isSafeUrl(thumb, { image: true })) reportUnsafe('thumbnail', 'Use an http(s) or site-relative image URL');
    const id = url ? youtubeId(url) : null;
    if (url && !isSafeUrl(url)) {
      reportUnsafe('url', 'Enter a valid YouTube URL');
      linkChecks?.push({ url, blockId: p.id, status: 'unsafe' });
    } else if (!id) {
      publishIssues.push({ code: 'invalid_video_url', stepId, path: `${scope}.blocks.${p.id}.url`, message: 'Enter a valid YouTube URL for video blocks' });
    } else {
      linkChecks?.push({ url: `https://www.youtube.com/watch?v=${id}`, blockId: p.id, status: 'unverified' });
    }
  }
}

/** Structurally safe email draft validation (§4): rejects schema errors and unsafe URLs even in drafts. */
export function validateEmailDesignDraft(input: unknown, stepId: string | null = null) {
  const issues: WorkflowIssue[] = [];
  const parsed = designSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({ code: 'invalid_email_design', stepId, path: issue.path.map(String).join('.'), message: issue.message });
    }
    return { valid: false, design: null as NewsletterDesign | null, issues };
  }
  const design = parsed.data;
  const ignoredPublish: WorkflowIssue[] = [];
  for (const block of allBlocks(design.body.content, BODY_SPEC)) inspectBlockLinks('body', block, stepId, issues, ignoredPublish);
  for (const block of allBlocks(design.email.content, EMAIL_LAYOUT_SPEC)) inspectBlockLinks('email', block, stepId, issues, ignoredPublish);
  return { valid: issues.length === 0, design, issues };
}

/** Full email document publish validation (§4 & §5). External links are always reported `unverified`. */
export function validateEmailDesign(input: unknown, stepId: string | null = null) {
  const draft = validateEmailDesignDraft(input, stepId);
  if (!draft.design) {
    return { valid: false, subject: '', preheader: '', issues: draft.issues, linkChecks: [] as EmailLinkCheck[] };
  }

  const design = draft.design;
  const issues: WorkflowIssue[] = [...draft.issues];
  const linkChecks: EmailLinkCheck[] = [];
  for (const p of saveProblems(design)) issues.push({ code: 'invalid_email_design', stepId, path: p.path, message: p.message });

  const rootProps = design.email.root.props;
  const subject = typeof rootProps.subject === 'string' ? rootProps.subject.trim() : '';
  const preheader = typeof rootProps.preheader === 'string' ? rootProps.preheader.trim() : '';
  const singleLine = (v: string) => !v.includes('\r') && !v.includes('\n') && !v.includes('\0');

  if (!visiblePlainText(subject)) issues.push({ code: 'subject_required', stepId, path: 'email.root.props.subject', message: subject ? 'Nothing is left of this subject when it is sent. Write it in your own words.' : 'Enter a subject line for this email' });
  else if (!singleLine(subject) || subject.length > 200) issues.push({ code: 'invalid_subject', stepId, path: 'email.root.props.subject', message: 'Enter a single-line subject of at most 200 characters' });

  if (!visiblePlainText(preheader)) issues.push({ code: 'preheader_required', stepId, path: 'email.root.props.preheader', message: preheader ? 'Nothing is left of this preview text when it is sent. Write it in your own words.' : 'Enter preview text for this email' });
  else if (!singleLine(preheader) || preheader.length > 300) issues.push({ code: 'invalid_preheader', stepId, path: 'email.root.props.preheader', message: 'Enter single-line preview text of at most 300 characters' });

  const visibleBody = [...visibleBlocks(design.body.content, BODY_SPEC)];
  const visibleEmail = [...visibleBlocks(visibleEmailBlocks(design.email), EMAIL_LAYOUT_SPEC)];
  if (!visibleBody.some(blockHasMeaningfulContent) && !visibleEmail.some(blockHasMeaningfulContent)) {
    issues.push({ code: 'empty_body', stepId, path: 'body.content', message: 'Add content to this email before turning on the automation' });
  }

  const ignoredUnsafe: WorkflowIssue[] = [];
  for (const block of visibleBody) inspectBlockLinks('body', block, stepId, ignoredUnsafe, issues, linkChecks);
  for (const block of visibleEmail) inspectBlockLinks('email', block, stepId, ignoredUnsafe, issues, linkChecks);

  return { valid: issues.length === 0, subject, preheader, issues, linkChecks };
}
