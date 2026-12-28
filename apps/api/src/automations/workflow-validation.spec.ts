import {
  MAX_NESTED_CHECKS,
  MAX_WORKFLOW_STEPS,
  WORKFLOW_SCHEMA_VERSION,
  type WorkflowGraph,
} from './workflow.schemas.js';
import {
  WORKFLOW_STARTER_KEYS,
  createWorkflowStarter,
} from './workflow-starters.js';
import {
  validateDraftWorkflow,
  validateEmailDesign,
  validatePublishWorkflow,
  validateTriggerAvailability,
} from './workflow-validation.js';

const REV_1 = '01900000-0000-7000-8000-000000000001';
const REV_2 = '01900000-0000-7000-8000-000000000002';
const SEG_1 = '01900000-0000-7000-8000-000000000010';
const TAG_1 = '01900000-0000-7000-8000-000000000020';

function baseGraph(overrides: Partial<WorkflowGraph> = {}): WorkflowGraph {
  return {
    schemaVersion: WORKFLOW_SCHEMA_VERSION,
    trigger: { type: 'SIGNUP' },
    audience: { type: 'EVERYONE' },
    reEntry: 'ONCE',
    first: 'e1',
    steps: [
      { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'end' },
      { id: 'end', type: 'END' },
    ],
    ...overrides,
  };
}

describe('workflow draft & publish validation', () => {
  it('parses all six workflow starters as valid drafts and requires configuration for the gift starter', () => {
    for (const key of WORKFLOW_STARTER_KEYS) {
      const starter = createWorkflowStarter(key, {
        name: 'Daily Dispatch',
        brandColor: '#2F5BEA',
        siteUrl: 'https://daily.mailbudget.app',
      });
      const draft = validateDraftWorkflow(starter.graph);
      expect(draft.valid, key).toBe(true);
      expect(draft.issues, key).toEqual([]);

      const publish = validatePublishWorkflow(starter.graph);
      if (key === 'send-free-gift') {
        expect(publish.valid).toBe(false);
        expect(publish.issues.map((i) => i.code)).toEqual(
          expect.arrayContaining([
            'form_required',
            'form_email_field_required',
            'form_consent_field_required',
          ]),
        );
      } else {
        expect(publish.valid, `${key}: ${JSON.stringify(publish.issues)}`).toBe(
          true,
        );
      }
    }
  });

  it('allows incomplete blank drafts in draft validation but rejects them at publish', () => {
    const blank: WorkflowGraph = {
      schemaVersion: 1,
      trigger: { type: 'SEGMENT_JOINED', segmentId: null },
      audience: { type: 'SEGMENT', segmentId: null },
      reEntry: 'ONCE',
      first: null,
      steps: [],
    };
    expect(validateDraftWorkflow(blank).valid).toBe(true);

    const publish = validatePublishWorkflow(blank);
    expect(publish.valid).toBe(false);
    expect(publish.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['segment_required', 'empty_workflow']),
    );
  });

  it('rejects unsupported step types (including Tell another app / webhooks) and unknown fields', () => {
    const withWebhook = {
      ...baseGraph(),
      steps: [
        {
          id: 'wh1',
          type: 'WEBHOOK',
          url: 'https://hooks.example.test/notify',
          next: null,
        },
      ],
      first: 'wh1',
    };
    const draft = validateDraftWorkflow(withWebhook);
    expect(draft.valid).toBe(false);
    expect(draft.issues[0]).toMatchObject({
      code: 'unsupported_step',
      stepId: 'wh1',
    });

    const withExtraField = { ...baseGraph(), extraField: true };
    expect(validateDraftWorkflow(withExtraField).valid).toBe(false);
  });

  it('rejects unsafe URLs and bad times/dates even in drafts', () => {
    const jsLink = {
      ...baseGraph(),
      trigger: { type: 'LINK_CLICKED', url: 'javascript:alert(1)' },
    };
    expect(validateDraftWorkflow(jsLink).valid).toBe(false);

    const unsubLink = {
      ...baseGraph(),
      trigger: {
        type: 'LINK_CLICKED',
        url: 'https://news.publinn.test/unsubscribe?token=abc',
      },
    };
    expect(validateDraftWorkflow(unsubLink).valid).toBe(false);

    const badLocalTime = {
      ...baseGraph(),
      first: 'w1',
      steps: [
        {
          id: 'w1',
          type: 'WAIT',
          amount: 1,
          unit: 'DAY',
          localTime: '25:99',
          next: 'e1',
        },
        { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
      ],
    };
    expect(validateDraftWorkflow(badLocalTime).valid).toBe(false);

    const unsupportedDateOccasion = {
      ...baseGraph(),
      trigger: { type: 'SPECIAL_DATE', occasion: 'BIRTHDAY' },
    };
    expect(validateDraftWorkflow(unsupportedDateOccasion).valid).toBe(false);

    const badWaitMax = {
      ...baseGraph(),
      first: 'w1',
      steps: [
        { id: 'w1', type: 'WAIT', amount: 100, unit: 'WEEK', next: 'e1' },
        { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
      ],
    };
    expect(validateDraftWorkflow(badWaitMax).valid).toBe(false);
  });

  it('rejects duplicate step IDs and size limits in draft and publish', () => {
    const dup = baseGraph({
      steps: [
        { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
        { id: 'e1', type: 'END' },
      ],
    });
    const res = validateDraftWorkflow(dup);
    expect(res.valid).toBe(false);
    expect(res.issues[0]).toMatchObject({
      code: 'duplicate_step_id',
      stepId: 'e1',
    });

    const tooManySteps = Array.from(
      { length: MAX_WORKFLOW_STEPS + 1 },
      (_, i) => ({
        id: `s${i}`,
        type: 'WAIT' as const,
        amount: 1,
        unit: 'DAY' as const,
        next: i < MAX_WORKFLOW_STEPS ? `s${i + 1}` : null,
      }),
    );
    const oversized = validateDraftWorkflow(
      baseGraph({ first: 's0', steps: tooManySteps }),
    );
    expect(oversized.valid).toBe(false);
    expect(oversized.issues[0].code).toBe('too_many_steps');
  });

  it('rejects undefined successors, unreachable steps, and graphs with no actions', () => {
    const badNext = validatePublishWorkflow(
      baseGraph({
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'missing' },
        ],
      }),
    );
    expect(badNext.valid).toBe(false);
    expect(badNext.issues).toContainEqual(
      expect.objectContaining({
        code: 'undefined_step_reference',
        stepId: 'e1',
        path: 'steps.0.next',
      }),
    );

    const disconnected = validatePublishWorkflow(
      baseGraph({
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'end' },
          { id: 'end', type: 'END' },
          { id: 'orphan', type: 'ADD_TAG', tagId: TAG_1, next: null },
        ],
      }),
    );
    expect(disconnected.valid).toBe(false);
    expect(disconnected.issues).toContainEqual(
      expect.objectContaining({ code: 'unreachable_step', stepId: 'orphan' }),
    );

    const noAction = validatePublishWorkflow(
      baseGraph({
        first: 'w1',
        steps: [
          { id: 'w1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'end' },
          { id: 'end', type: 'END' },
        ],
      }),
    );
    expect(noAction.valid).toBe(false);
    expect(noAction.issues).toContainEqual(
      expect.objectContaining({ code: 'no_action_steps' }),
    );
  });

  it('rejects cycles (direct self-loop and multi-step cycle)', () => {
    const selfLoop = validatePublishWorkflow(
      baseGraph({
        steps: [{ id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'e1' }],
      }),
    );
    expect(selfLoop.valid).toBe(false);
    expect(selfLoop.issues).toContainEqual(
      expect.objectContaining({ code: 'cycle_detected', stepId: 'e1' }),
    );

    const multiCycle = validatePublishWorkflow(
      baseGraph({
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'w1' },
          { id: 'w1', type: 'WAIT', amount: 2, unit: 'DAY', next: 'c1' },
          {
            id: 'c1',
            type: 'CHECK',
            rule: { type: 'PAID', planId: null },
            yes: 'e1',
            no: 'end',
          },
          { id: 'end', type: 'END' },
        ],
      }),
    );
    expect(multiCycle.valid).toBe(false);
    expect(multiCycle.issues).toContainEqual(
      expect.objectContaining({ code: 'cycle_detected', stepId: 'c1' }),
    );
  });

  it('enforces max 10 nested checks per path', () => {
    const checks = Array.from({ length: MAX_NESTED_CHECKS + 1 }, (_, i) => ({
      id: `c${i}`,
      type: 'CHECK' as const,
      rule: { type: 'IN_SEGMENT' as const, segmentId: SEG_1 },
      yes: i < MAX_NESTED_CHECKS ? `c${i + 1}` : 'e1',
      no: null,
    }));
    const res = validatePublishWorkflow(
      baseGraph({
        first: 'c0',
        steps: [
          ...checks,
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
        ],
      }),
    );
    expect(res.valid).toBe(false);
    expect(res.issues).toContainEqual(
      expect.objectContaining({
        code: 'too_many_nested_checks',
        stepId: `c${MAX_NESTED_CHECKS}`,
      }),
    );
  });

  it('requires engagement checks to reference an email on every incoming path and validates wait binding', () => {
    // Email e1 only on the YES branch of c0, skipped on NO branch -> c1 cannot check OPENED e1.
    const partialPath = validatePublishWorkflow(
      baseGraph({
        first: 'c0',
        steps: [
          {
            id: 'c0',
            type: 'CHECK',
            rule: { type: 'PAID', planId: null },
            yes: 'e1',
            no: 'c1',
          },
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'c1' },
          {
            id: 'c1',
            type: 'CHECK',
            rule: { type: 'OPENED', emailStepId: 'e1' },
            yes: null,
            no: 'e2',
          },
          { id: 'e2', type: 'EMAIL', emailRevisionId: REV_2, next: null },
        ],
      }),
    );
    expect(partialPath.valid).toBe(false);
    expect(partialPath.issues).toContainEqual(
      expect.objectContaining({
        code: 'check_email_not_on_all_paths',
        stepId: 'c1',
      }),
    );

    // Wait before email cannot be bound as wait window for that email.
    const waitBeforeEmail = validatePublishWorkflow(
      baseGraph({
        first: 'w0',
        steps: [
          { id: 'w0', type: 'WAIT', amount: 1, unit: 'DAY', next: 'e1' },
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'c1' },
          {
            id: 'c1',
            type: 'CHECK',
            rule: { type: 'OPENED', emailStepId: 'e1', waitStepId: 'w0' },
            yes: null,
            no: 'e2',
          },
          { id: 'e2', type: 'EMAIL', emailRevisionId: REV_2, next: null },
        ],
      }),
    );
    expect(waitBeforeEmail.valid).toBe(false);
    expect(waitBeforeEmail.issues).toContainEqual(
      expect.objectContaining({
        code: 'check_wait_not_after_email',
        stepId: 'c1',
      }),
    );

    // Derives the single immediately preceding wait automatically when waitStepId is omitted.
    const derived = validatePublishWorkflow(
      baseGraph({
        first: 'e1',
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'w1' },
          { id: 'w1', type: 'WAIT', amount: 3, unit: 'DAY', next: 'c1' },
          {
            id: 'c1',
            type: 'CHECK',
            rule: { type: 'CLICKED', emailStepId: 'e1', linkUrl: null },
            yes: null,
            no: 'e2',
          },
          { id: 'e2', type: 'EMAIL', emailRevisionId: REV_2, next: null },
        ],
      }),
    );
    expect(derived.valid).toBe(true);
    expect(derived.waitBindings).toEqual({ c1: 'w1' });

    // Ambiguous multiple incoming waits without explicit waitStepId fails.
    const ambiguous = validatePublishWorkflow(
      baseGraph({
        first: 'e1',
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'c0' },
          {
            id: 'c0',
            type: 'CHECK',
            rule: { type: 'PAID', planId: null },
            yes: 'w1',
            no: 'w2',
          },
          { id: 'w1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'c1' },
          { id: 'w2', type: 'WAIT', amount: 2, unit: 'DAY', next: 'c1' },
          {
            id: 'c1',
            type: 'CHECK',
            rule: { type: 'OPENED', emailStepId: 'e1' },
            yes: null,
            no: 'e2',
          },
          { id: 'e2', type: 'EMAIL', emailRevisionId: REV_2, next: null },
        ],
      }),
    );
    expect(ambiguous.valid).toBe(false);
    expect(ambiguous.issues).toContainEqual(
      expect.objectContaining({ code: 'ambiguous_check_wait', stepId: 'c1' }),
    );
  });

  it('refuses unbuilt triggers and unapproved form confirmation at preflight', () => {
    const formIssues = validateTriggerAvailability(
      {
        type: 'FORM_SUBMITTED',
        formId: REV_1,
        emailFieldId: 'email',
        consentFieldId: 'agree',
      },
      { formConfirmationEnabled: false, enabledTriggers: new Set() },
    );
    expect(formIssues).toEqual([
      expect.objectContaining({ code: 'form_identity_unavailable' }),
    ]);

    const signupIssues = validateTriggerAvailability(
      { type: 'SIGNUP' },
      { formConfirmationEnabled: false, enabledTriggers: new Set() },
    );
    expect(signupIssues).toEqual([
      expect.objectContaining({ code: 'trigger_unavailable' }),
    ]);
  });

  it('requires subject, preview text, content, and configured buttons while leaving external links unverified', () => {
    const starter = createWorkflowStarter('welcome-new-readers', {
      name: 'Morning Paper',
      siteUrl: 'https://morning.mailbudget.app',
    });
    const email2 = structuredClone(starter.emails.email_2.design);
    const ok = validateEmailDesign(email2, 'email_2');
    expect(ok.valid).toBe(true);
    expect(ok.linkChecks).toContainEqual(
      expect.objectContaining({
        url: 'https://morning.mailbudget.app/',
        status: 'unverified',
      }),
    );

    email2.email.root.props.subject = '   ';
    email2.email.root.props.preheader = '';
    const missing = validateEmailDesign(email2, 'email_2');
    expect(missing.valid).toBe(false);
    expect(missing.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'subject_required',
          stepId: 'email_2',
          path: 'email.root.props.subject',
        }),
        expect.objectContaining({
          code: 'preheader_required',
          stepId: 'email_2',
          path: 'email.root.props.preheader',
        }),
      ]),
    );
  });
});
