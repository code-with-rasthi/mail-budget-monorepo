import { allBlocks, type PuckBlock } from '../documents/puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from '../documents/post-documents.js';
import { isSafeUrl } from '../documents/safe-url.js';
import {
  designSchema,
  saveProblems,
  type NewsletterDesign,
} from '../templates/template-design.js';
import {
  MAX_NESTED_CHECKS,
  MAX_WORKFLOW_STEPS,
  workflowGraphSchema,
  type TriggerType,
  type WorkflowGraph,
  type WorkflowStep,
  type WorkflowTrigger,
} from './workflow.schemas.js';

export interface WorkflowIssue {
  code: string;
  stepId: string | null;
  path: string;
  message: string;
}

export interface DraftValidationResult {
  valid: boolean;
  graph: WorkflowGraph | null;
  issues: WorkflowIssue[];
}

export interface PublishValidationResult {
  valid: boolean;
  issues: WorkflowIssue[];
  waitBindings: Record<string, string | null>;
}

export interface EmailLinkCheck {
  url: string;
  blockId: string;
  status: 'unverified' | 'blank' | 'unsafe' | 'internal';
}

export interface EmailDesignValidationResult {
  valid: boolean;
  subject: string;
  preheader: string;
  issues: WorkflowIssue[];
  linkChecks: EmailLinkCheck[];
}

export interface CapabilityFlags {
  formConfirmationEnabled: boolean;
  enabledTriggers?: ReadonlySet<TriggerType>;
}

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

function issuePathToStepId(
  rawInput: unknown,
  path: readonly PropertyKey[],
): string | null {
  if (path[0] !== 'steps' || typeof path[1] !== 'number') return null;
  const steps = (rawInput as { steps?: unknown[] } | null)?.steps;
  const step = Array.isArray(steps) ? steps[path[1]] : null;
  const id = (step as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id.trim() ? id : null;
}

/**
 * Structurally safe draft validation (§4): incomplete references and empty graphs are allowed,
 * while unknown step types, unsafe links, duplicate step IDs and excessive size are rejected.
 */
export function validateDraftWorkflow(input: unknown): DraftValidationResult {
  const parsed = workflowGraphSchema.safeParse(input);
  if (!parsed.success) {
    const issues: WorkflowIssue[] = parsed.error.issues.map((issue) => {
      const pathStr = issue.path.map(String).join('.');
      const isStepType =
        issue.path[0] === 'steps' &&
        (issue.path[2] === 'type' || issue.code === 'invalid_union');
      return {
        code: isStepType ? 'unsupported_step' : 'invalid_workflow_schema',
        stepId: issuePathToStepId(input, issue.path),
        path: pathStr,
        message: issue.message,
      };
    });
    return { valid: false, graph: null, issues };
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
      issues.push({
        code: 'duplicate_step_id',
        stepId: step.id,
        path: `steps.${index}.id`,
        message: `Duplicate step id "${step.id}"`,
      });
    } else {
      seen.add(step.id);
    }
  });

  return { valid: issues.length === 0, graph: issues.length === 0 ? graph : null, issues };
}

function reachableWithout(
  first: string,
  byId: Map<string, WorkflowStep>,
  blockedId?: string,
): Set<string> {
  const visited = new Set<string>();
  if (first === blockedId) return visited;
  const queue = [first];
  visited.add(first);
  while (queue.length) {
    const id = queue.shift()!;
    const step = byId.get(id);
    if (!step) continue;
    for (const { target } of successorsOf(step)) {
      if (target === blockedId || visited.has(target) || !byId.has(target))
        continue;
      visited.add(target);
      queue.push(target);
    }
  }
  return visited;
}

/**
 * Full graph publish validation (§4): connected, finite, acyclic, unique IDs, defined successors,
 * required fields, engagement check email dominance and wait binding, and nested check bounds.
 */
export function validatePublishWorkflow(
  graph: WorkflowGraph,
): PublishValidationResult {
  const issues: WorkflowIssue[] = [];
  const waitBindings: Record<string, string | null> = {};

  const draft = validateDraftWorkflow(graph);
  if (!draft.valid) {
    return { valid: false, issues: draft.issues, waitBindings };
  }

  // Trigger & audience completeness.
  if (graph.audience.type === 'SEGMENT' && !graph.audience.segmentId) {
    issues.push({
      code: 'segment_required',
      stepId: null,
      path: 'audience.segmentId',
      message: 'Choose a segment for the audience',
    });
  }
  if (graph.trigger.type === 'SEGMENT_JOINED' && !graph.trigger.segmentId) {
    issues.push({
      code: 'segment_required',
      stepId: null,
      path: 'trigger.segmentId',
      message: 'Choose a segment to start this automation',
    });
  }
  if (graph.trigger.type === 'FORM_SUBMITTED') {
    if (!graph.trigger.formId) {
      issues.push({
        code: 'form_required',
        stepId: null,
        path: 'trigger.formId',
        message: 'Choose a live form to start this automation',
      });
    }
    if (!graph.trigger.emailFieldId) {
      issues.push({
        code: 'form_email_field_required',
        stepId: null,
        path: 'trigger.emailFieldId',
        message: 'Choose the email field on the form',
      });
    }
    if (!graph.trigger.consentFieldId) {
      issues.push({
        code: 'form_consent_field_required',
        stepId: null,
        path: 'trigger.consentFieldId',
        message: 'Choose the confirmation checkbox field on the form',
      });
    }
  }

  const byId = new Map<string, WorkflowStep>();
  const indexById = new Map<string, number>();
  graph.steps.forEach((step, index) => {
    byId.set(step.id, step);
    indexById.set(step.id, index);
  });

  if (!graph.first || graph.steps.length === 0) {
    issues.push({
      code: 'empty_workflow',
      stepId: null,
      path: 'first',
      message: 'Add at least one step before turning on this automation',
    });
    return { valid: false, issues, waitBindings };
  }

  if (!byId.has(graph.first)) {
    issues.push({
      code: 'undefined_step_reference',
      stepId: null,
      path: 'first',
      message: `Starting step "${graph.first}" does not exist`,
    });
    return { valid: false, issues, waitBindings };
  }

  // Defined successors & step-level required configuration.
  for (const step of graph.steps) {
    const idx = indexById.get(step.id)!;
    for (const { field, target } of successorsOf(step)) {
      if (!byId.has(target)) {
        issues.push({
          code: 'undefined_step_reference',
          stepId: step.id,
          path: `steps.${idx}.${field}`,
          message: `Step "${step.id}" points to missing step "${target}"`,
        });
      }
    }
    if (step.type === 'EMAIL' && !step.emailRevisionId) {
      issues.push({
        code: 'email_required',
        stepId: step.id,
        path: `steps.${idx}.emailRevisionId`,
        message: 'Save the email content before turning on this automation',
      });
    }
    if (step.type === 'ADD_TAG' && !step.tagId) {
      issues.push({
        code: 'tag_required',
        stepId: step.id,
        path: `steps.${idx}.tagId`,
        message: 'Choose a tag to add',
      });
    }
    if (step.type === 'CHECK') {
      if (step.rule.type === 'IN_SEGMENT' && !step.rule.segmentId) {
        issues.push({
          code: 'segment_required',
          stepId: step.id,
          path: `steps.${idx}.rule.segmentId`,
          message: 'Choose a segment to check',
        });
      }
      if (
        (step.rule.type === 'OPENED' || step.rule.type === 'CLICKED') &&
        !step.rule.emailStepId
      ) {
        issues.push({
          code: 'check_email_required',
          stepId: step.id,
          path: `steps.${idx}.rule.emailStepId`,
          message: 'Choose an earlier email to check',
        });
      }
    }
  }

  // Reachability (connected graph).
  const reachable = reachableWithout(graph.first, byId);
  for (const step of graph.steps) {
    if (!reachable.has(step.id)) {
      issues.push({
        code: 'unreachable_step',
        stepId: step.id,
        path: `steps.${indexById.get(step.id)!}`,
        message: `Step "${step.id}" is not connected to the start of the automation`,
      });
    }
  }

  const hasActionable = [...reachable].some((id) => {
    const type = byId.get(id)?.type;
    return type === 'EMAIL' || type === 'ADD_TAG';
  });
  if (!hasActionable) {
    issues.push({
      code: 'no_action_steps',
      stepId: null,
      path: 'steps',
      message: 'Add at least one email or tag step before turning on this automation',
    });
  }

  // Cycle detection across all steps (3-color DFS).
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
          issues.push({
            code: 'cycle_detected',
            stepId: step.id,
            path: `steps.${indexById.get(step.id)!}.${field}`,
            message: `Step "${step.id}" creates a loop back to "${target}"`,
          });
        } else if (c === 0) {
          dfsCycle(target);
        }
      }
    }
    color.set(id, 2);
  };
  dfsCycle(graph.first);
  for (const step of graph.steps) {
    if ((color.get(step.id) ?? 0) === 0) dfsCycle(step.id);
  }

  if (hasCycle) {
    return { valid: false, issues, waitBindings };
  }

  // Incoming edges & topological order on the reachable DAG.
  const incoming = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of reachable) {
    incoming.set(id, []);
    inDegree.set(id, 0);
  }
  for (const id of reachable) {
    const step = byId.get(id)!;
    const seenTargets = new Set<string>();
    for (const { target } of successorsOf(step)) {
      if (!reachable.has(target) || seenTargets.has(target)) continue;
      seenTargets.add(target);
      incoming.get(target)!.push(id);
      inDegree.set(target, inDegree.get(target)! + 1);
    }
  }

  // Max nested checks depth check (<= 10).
  const maxChecksBefore = new Map<string, number>();
  const topoQueue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) {
      topoQueue.push(id);
      maxChecksBefore.set(id, 0);
    }
  }
  while (topoQueue.length) {
    const id = topoQueue.shift()!;
    const step = byId.get(id)!;
    const depth = (maxChecksBefore.get(id) ?? 0) + (step.type === 'CHECK' ? 1 : 0);
    if (step.type === 'CHECK' && depth > MAX_NESTED_CHECKS) {
      issues.push({
        code: 'too_many_nested_checks',
        stepId: step.id,
        path: `steps.${indexById.get(step.id)!}`,
        message: `You can nest at most ${MAX_NESTED_CHECKS} checks on one path`,
      });
    }
    const seenTargets = new Set<string>();
    for (const { target } of successorsOf(step)) {
      if (!reachable.has(target) || seenTargets.has(target)) continue;
      seenTargets.add(target);
      maxChecksBefore.set(
        target,
        Math.max(maxChecksBefore.get(target) ?? 0, depth),
      );
      const nextDeg = inDegree.get(target)! - 1;
      inDegree.set(target, nextDeg);
      if (nextDeg === 0) topoQueue.push(target);
    }
  }

  // Engagement check validation: referenced email on every incoming path + wait binding.
  const strictlyDominates = (a: string, b: string) =>
    a !== b && !reachableWithout(graph.first!, byId, a).has(b);

  for (const id of reachable) {
    const step = byId.get(id)!;
    if (
      step.type !== 'CHECK' ||
      (step.rule.type !== 'OPENED' && step.rule.type !== 'CLICKED')
    ) {
      continue;
    }
    const idx = indexById.get(step.id)!;
    const emailStepId = step.rule.emailStepId;
    if (!emailStepId) continue;

    const emailStep = byId.get(emailStepId);
    if (!emailStep || emailStep.type !== 'EMAIL') {
      issues.push({
        code: 'invalid_check_email',
        stepId: step.id,
        path: `steps.${idx}.rule.emailStepId`,
        message: `Referenced email step "${emailStepId}" does not exist`,
      });
      continue;
    }
    if (!strictlyDominates(emailStepId, step.id)) {
      issues.push({
        code: 'check_email_not_on_all_paths',
        stepId: step.id,
        path: `steps.${idx}.rule.emailStepId`,
        message: `Email "${emailStepId}" must occur before this check on every path`,
      });
      continue;
    }

    const explicitWaitId = step.rule.waitStepId ?? null;
    if (explicitWaitId) {
      const waitStep = byId.get(explicitWaitId);
      if (!waitStep || waitStep.type !== 'WAIT') {
        issues.push({
          code: 'invalid_check_wait',
          stepId: step.id,
          path: `steps.${idx}.rule.waitStepId`,
          message: `Referenced wait step "${explicitWaitId}" does not exist`,
        });
      } else if (
        !strictlyDominates(explicitWaitId, step.id) ||
        !strictlyDominates(emailStepId, explicitWaitId)
      ) {
        issues.push({
          code: 'check_wait_not_after_email',
          stepId: step.id,
          path: `steps.${idx}.rule.waitStepId`,
          message: `Wait "${explicitWaitId}" must occur after email "${emailStepId}" on every path to this check`,
        });
      } else {
        waitBindings[step.id] = explicitWaitId;
      }
      continue;
    }

    const preds = incoming.get(step.id) ?? [];
    if (preds.length === 1) {
      const onlyPred = byId.get(preds[0]);
      if (onlyPred?.type === 'WAIT') {
        if (!strictlyDominates(emailStepId, onlyPred.id)) {
          issues.push({
            code: 'check_wait_not_after_email',
            stepId: step.id,
            path: `steps.${idx}.rule.waitStepId`,
            message: `Wait "${onlyPred.id}" must follow email "${emailStepId}"`,
          });
        } else {
          waitBindings[step.id] = onlyPred.id;
        }
      } else {
        waitBindings[step.id] = null;
      }
    } else {
      const waitPreds = preds.filter((p) => byId.get(p)?.type === 'WAIT');
      if (waitPreds.length > 0) {
        issues.push({
          code: 'ambiguous_check_wait',
          stepId: step.id,
          path: `steps.${idx}.rule.waitStepId`,
          message: 'Specify which wait window this engagement check uses',
        });
      } else {
        waitBindings[step.id] = null;
      }
    }
  }

  return { valid: issues.length === 0, issues, waitBindings };
}

/**
 * Enforces capability availability at preflight (Decision #2 & #7):
 * unavailable triggers and unapproved form confirmation are refused, never silently accepted.
 */
export function validateTriggerAvailability(
  trigger: WorkflowTrigger,
  flags: CapabilityFlags,
): WorkflowIssue[] {
  if (trigger.type === 'FORM_SUBMITTED' && !flags.formConfirmationEnabled) {
    return [
      {
        code: 'form_identity_unavailable',
        stepId: null,
        path: 'trigger',
        message:
          'Form-triggered automations require reader verification, which is not enabled yet.',
      },
    ];
  }
  if (!flags.enabledTriggers?.has(trigger.type)) {
    return [
      {
        code: 'trigger_unavailable',
        stepId: null,
        path: 'trigger',
        message: `The ${trigger.type} trigger is not available yet.`,
      },
    ];
  }
  return [];
}

function stripHtmlText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function blockHasMeaningfulContent(block: PuckBlock): boolean {
  const p = block.props;
  if (block.type === 'BodyText' || block.type === 'BodyHeading' || block.type === 'BodyList') {
    return typeof p.html === 'string' && stripHtmlText(p.html).length > 0;
  }
  if (block.type === 'EmailText' || block.type === 'EmailHeading') {
    const text = typeof p.text === 'string' ? p.text.trim() : '';
    const rawHtml =
      p.inlineContent && typeof p.inlineContent === 'object'
        ? (p.inlineContent as { html?: unknown }).html
        : undefined;
    const inlineHtml = typeof rawHtml === 'string' ? rawHtml : '';
    return text.length > 0 || stripHtmlText(inlineHtml).length > 0;
  }
  if (block.type === 'BodyButton') {
    return typeof p.label === 'string' && p.label.trim().length > 0;
  }
  if (block.type === 'BodyImage' || block.type === 'EmailImage') {
    return typeof p.src === 'string' && p.src.trim().length > 0;
  }
  return false;
}

function classifyLink(
  url: string,
  blockId: string,
): EmailLinkCheck {
  const trimmed = url.trim();
  if (!trimmed) return { url: '', blockId, status: 'blank' };
  if (!isSafeUrl(trimmed)) return { url: trimmed, blockId, status: 'unsafe' };
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return { url: trimmed, blockId, status: 'internal' };
  }
  // External link reachability is never checked in API requests (Decision #4).
  return { url: trimmed, blockId, status: 'unverified' };
}

/**
 * Validates one editable newsletter email document for automation publish readiness (§4 & §5).
 * Checks design schema, Article Content + Unsubscribe widget, subject, required preview text,
 * meaningful body, blank CTA buttons, and external link reporting (always `unverified`).
 */
export function validateEmailDesign(
  input: unknown,
  stepId: string | null = null,
): EmailDesignValidationResult {
  const issues: WorkflowIssue[] = [];
  const linkChecks: EmailLinkCheck[] = [];

  const parsed = designSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({
        code: 'invalid_email_design',
        stepId,
        path: issue.path.map(String).join('.'),
        message: issue.message,
      });
    }
    return { valid: false, subject: '', preheader: '', issues, linkChecks };
  }

  const design: NewsletterDesign = parsed.data;
  for (const problem of saveProblems(design)) {
    issues.push({
      code: 'invalid_email_design',
      stepId,
      path: problem.path,
      message: problem.message,
    });
  }

  const rootProps = design.email.root.props;
  const subject = typeof rootProps.subject === 'string' ? rootProps.subject.trim() : '';
  const preheader = typeof rootProps.preheader === 'string' ? rootProps.preheader.trim() : '';

  if (!subject) {
    issues.push({
      code: 'subject_required',
      stepId,
      path: 'email.root.props.subject',
      message: 'Enter a subject line for this email',
    });
  } else if (
    subject.includes('\r') ||
    subject.includes('\n') ||
    subject.includes('\0') ||
    subject.length > 200
  ) {
    issues.push({
      code: 'invalid_subject',
      stepId,
      path: 'email.root.props.subject',
      message: 'Enter a single-line subject of at most 200 characters',
    });
  }

  if (!preheader) {
    issues.push({
      code: 'preheader_required',
      stepId,
      path: 'email.root.props.preheader',
      message: 'Enter preview text for this email',
    });
  } else if (
    preheader.includes('\r') ||
    preheader.includes('\n') ||
    preheader.includes('\0') ||
    preheader.length > 300
  ) {
    issues.push({
      code: 'invalid_preheader',
      stepId,
      path: 'email.root.props.preheader',
      message: 'Enter single-line preview text of at most 300 characters',
    });
  }

  const bodyBlocks = [...allBlocks(design.body.content, BODY_SPEC)];
  const emailBlocks = [...allBlocks(design.email.content, EMAIL_LAYOUT_SPEC)];
  const hasContent =
    bodyBlocks.some(blockHasMeaningfulContent) ||
    emailBlocks.some(blockHasMeaningfulContent);
  if (!hasContent) {
    issues.push({
      code: 'empty_body',
      stepId,
      path: 'body.content',
      message: 'Add content to this email before turning on the automation',
    });
  }

  for (const block of bodyBlocks) {
    if (block.type === 'BodyButton') {
      const href = typeof block.props.href === 'string' ? block.props.href : '';
      const check = classifyLink(href, block.props.id);
      linkChecks.push(check);
      if (check.status === 'blank') {
        issues.push({
          code: 'blank_button_link',
          stepId,
          path: `body.blocks.${block.props.id}.href`,
          message: 'Add a destination link for every button before turning on this automation',
        });
      }
    } else if (block.type === 'BodyImage' && typeof block.props.href === 'string' && block.props.href) {
      linkChecks.push(classifyLink(block.props.href, block.props.id));
    }
  }
  for (const block of emailBlocks) {
    if (block.type === 'EmailButton') {
      const style = block.props.style as Record<string, unknown>;
      const url = typeof style.url === 'string' ? style.url : '';
      const check = classifyLink(url, block.props.id);
      linkChecks.push(check);
      if (check.status === 'blank') {
        issues.push({
          code: 'blank_button_link',
          stepId,
          path: `email.blocks.${block.props.id}.style.url`,
          message: 'Add a destination link for every button before turning on this automation',
        });
      }
    } else if (block.type === 'EmailImage' && typeof block.props.href === 'string' && block.props.href) {
      linkChecks.push(classifyLink(block.props.href, block.props.id));
    }
  }

  return { valid: issues.length === 0, subject, preheader, issues, linkChecks };
}
