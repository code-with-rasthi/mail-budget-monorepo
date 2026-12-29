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
  validateEmailDesignDraft,
  validatePublishWorkflow,
  validateTriggerAvailability,
  visiblePlainText,
  visibleRichText,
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

function starterDesign() {
  return structuredClone(
    createWorkflowStarter('welcome-new-readers', {
      name: 'Morning Paper',
      siteUrl: 'https://morning.mailbudget.app',
    }).emails.email_1.design,
  );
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

  it('normalizes uppercase UUIDs and accepts uppercase HTTPS tracked links including /help/unsubscribe-options', () => {
    const upper = '01900000-0000-7000-8000-0000000000AB';
    const draft = validateDraftWorkflow(
      baseGraph({
        trigger: {
          type: 'LINK_CLICKED',
          url: 'HTTPS://news.publinn.test/help/unsubscribe-options',
          sendId: upper,
          postId: upper,
        },
        audience: { type: 'SEGMENT', segmentId: upper },
      }),
    );
    expect(draft.valid).toBe(true);
    expect(draft.graph?.audience).toEqual({
      type: 'SEGMENT',
      segmentId: upper.toLowerCase(),
    });
    expect(draft.graph?.trigger).toMatchObject({
      sendId: upper.toLowerCase(),
      postId: upper.toLowerCase(),
    });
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

    expect(validateDraftWorkflow({ ...baseGraph(), extraField: true }).valid).toBe(
      false,
    );
  });

  it('rejects unsafe URLs, over-2000-char tracked links and bad times/dates even in drafts', () => {
    expect(
      validateDraftWorkflow({
        ...baseGraph(),
        trigger: { type: 'LINK_CLICKED', url: 'javascript:alert(1)' },
      }).valid,
    ).toBe(false);

    expect(
      validateDraftWorkflow({
        ...baseGraph(),
        trigger: {
          type: 'LINK_CLICKED',
          url: 'https://news.publinn.test/unsubscribe?token=abc',
        },
      }).valid,
    ).toBe(false);

    expect(
      validateDraftWorkflow({
        ...baseGraph(),
        trigger: {
          type: 'LINK_CLICKED',
          url: `https://news.publinn.test/${'a'.repeat(2000)}`,
        },
      }).valid,
    ).toBe(false);

    expect(
      validateDraftWorkflow({
        ...baseGraph(),
        first: 'w1',
        steps: [
          { id: 'w1', type: 'WAIT', amount: 1, unit: 'DAY', localTime: '25:99', next: 'e1' },
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
        ],
      }).valid,
    ).toBe(false);

    expect(
      validateDraftWorkflow({
        ...baseGraph(),
        trigger: { type: 'SPECIAL_DATE', occasion: 'BIRTHDAY' },
      }).valid,
    ).toBe(false);

    expect(
      validateDraftWorkflow({
        ...baseGraph(),
        first: 'w1',
        steps: [
          { id: 'w1', type: 'WAIT', amount: 100, unit: 'WEEK', next: 'e1' },
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
        ],
      }).valid,
    ).toBe(false);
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
        steps: [{ id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'missing' }],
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

  it('rejects cycles and enforces max 10 nested checks per path', () => {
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
          { id: 'c1', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: 'e1', no: 'end' },
          { id: 'end', type: 'END' },
        ],
      }),
    );
    expect(multiCycle.valid).toBe(false);
    expect(multiCycle.issues).toContainEqual(
      expect.objectContaining({ code: 'cycle_detected', stepId: 'c1' }),
    );

    const checks = Array.from({ length: MAX_NESTED_CHECKS + 1 }, (_, i) => ({
      id: `c${i}`,
      type: 'CHECK' as const,
      rule: { type: 'IN_SEGMENT' as const, segmentId: SEG_1 },
      yes: i < MAX_NESTED_CHECKS ? `c${i + 1}` : 'e1',
      no: null,
    }));
    const nested = validatePublishWorkflow(
      baseGraph({
        first: 'c0',
        steps: [
          ...checks,
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
        ],
      }),
    );
    expect(nested.valid).toBe(false);
    expect(nested.issues).toContainEqual(
      expect.objectContaining({
        code: 'too_many_nested_checks',
        stepId: `c${MAX_NESTED_CHECKS}`,
      }),
    );
  });

  it('validates engagement check dominance, wait bindings and preserves __proto__ step IDs safely', () => {
    const partialPath = validatePublishWorkflow(
      baseGraph({
        first: 'c0',
        steps: [
          { id: 'c0', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: 'e1', no: 'c1' },
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'c1' },
          { id: 'c1', type: 'CHECK', rule: { type: 'OPENED', emailStepId: 'e1' }, yes: null, no: 'e2' },
          { id: 'e2', type: 'EMAIL', emailRevisionId: REV_2, next: null },
        ],
      }),
    );
    expect(partialPath.valid).toBe(false);
    expect(partialPath.issues).toContainEqual(
      expect.objectContaining({ code: 'check_email_not_on_all_paths', stepId: 'c1' }),
    );

    const waitBeforeEmail = validatePublishWorkflow(
      baseGraph({
        first: 'w0',
        steps: [
          { id: 'w0', type: 'WAIT', amount: 1, unit: 'DAY', next: 'e1' },
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'c1' },
          { id: 'c1', type: 'CHECK', rule: { type: 'OPENED', emailStepId: 'e1', waitStepId: 'w0' }, yes: null, no: 'e2' },
          { id: 'e2', type: 'EMAIL', emailRevisionId: REV_2, next: null },
        ],
      }),
    );
    expect(waitBeforeEmail.valid).toBe(false);
    expect(waitBeforeEmail.issues).toContainEqual(
      expect.objectContaining({ code: 'check_wait_not_after_email', stepId: 'c1' }),
    );

    // Step ID "__proto__" must keep its wait binding without touching Object.prototype.
    const protoCheck = validatePublishWorkflow(
      baseGraph({
        first: 'e1',
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'w1' },
          { id: 'w1', type: 'WAIT', amount: 3, unit: 'DAY', next: '__proto__' },
          { id: '__proto__', type: 'CHECK', rule: { type: 'CLICKED', emailStepId: 'e1', linkUrl: null }, yes: null, no: 'e2' },
          { id: 'e2', type: 'EMAIL', emailRevisionId: REV_2, next: null },
        ],
      }),
    );
    expect(protoCheck.valid).toBe(true);
    expect(protoCheck.waitBindings.get('__proto__')).toBe('w1');

    const ambiguous = validatePublishWorkflow(
      baseGraph({
        first: 'e1',
        steps: [
          { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: 'c0' },
          { id: 'c0', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: 'w1', no: 'w2' },
          { id: 'w1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'c1' },
          { id: 'w2', type: 'WAIT', amount: 2, unit: 'DAY', next: 'c1' },
          { id: 'c1', type: 'CHECK', rule: { type: 'OPENED', emailStepId: 'e1' }, yes: null, no: 'e2' },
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
    expect(
      validateTriggerAvailability(
        { type: 'FORM_SUBMITTED', formId: REV_1, emailFieldId: 'email', consentFieldId: 'agree' },
        { formConfirmationEnabled: false, enabledTriggers: new Set() },
      ),
    ).toEqual([expect.objectContaining({ code: 'form_identity_unavailable' })]);

    expect(
      validateTriggerAvailability(
        { type: 'SIGNUP' },
        { formConfirmationEnabled: false, enabledTriggers: new Set() },
      ),
    ).toEqual([expect.objectContaining({ code: 'trigger_unavailable' })]);
  });

  it('inspects rich-text anchors, inline content, social profiles and video URLs in draft and publish', () => {
    // Rich-text javascript: anchor (raw and entity-encoded) fails even in draft.
    const unsafeBody = starterDesign();
    unsafeBody.body.content = [
      {
        type: 'BodyText',
        props: {
          id: 't1',
          html: '<p>Read <a href="javascript:alert(1)">here</a> and <a href="&#106;avascript:alert(2)">there</a></p>',
          style: {},
        },
      },
    ];
    expect(validateEmailDesignDraft(unsafeBody, 'e1').issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'unsafe_link', stepId: 'e1', path: 'body.blocks.t1.html' }),
      ]),
    );

    // Rich-text https anchor, EmailText inlineContent anchor, social profile and YouTube video appear in linkChecks as unverified.
    const rich = starterDesign();
    rich.body.content = [
      {
        type: 'BodyText',
        props: { id: 't2', html: '<p>See <a href="https://docs.publinn.test/start">guide</a></p>', style: {} },
      },
      {
        type: 'BodyVideo',
        props: { id: 'v1', url: 'https://youtu.be/dQw4w9WgXcQ', thumbnail: '', title: 'Intro', style: {} },
      },
    ];
    rich.email.content.splice(
      1,
      0,
      {
        type: 'EmailText',
        props: {
          id: 'et1',
          text: '',
          inlineContent: { html: '<p><a href="https://blog.publinn.test/note">Note</a></p>' },
          style: {},
        },
      },
      {
        type: 'EmailSocialLinks',
        props: {
          id: 'soc1',
          display: 'Icons only',
          iconTone: 'Dark',
          iconSize: 16,
          profiles: { x: 'https://x.com/publinn' },
          style: {},
        },
      },
    );
    const ok = validateEmailDesign(rich, 'e1');
    expect(ok.valid, JSON.stringify(ok.issues)).toBe(true);
    expect(ok.linkChecks).toEqual(
      expect.arrayContaining([
        { url: 'https://docs.publinn.test/start', blockId: 't2', status: 'unverified' },
        { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', blockId: 'v1', status: 'unverified' },
        { url: 'https://blog.publinn.test/note', blockId: 'et1', status: 'unverified' },
        { url: 'https://x.com/publinn', blockId: 'soc1', status: 'unverified' },
      ]),
    );

    // Unsafe social profile & unsafe video URL fail even in drafts; non-YouTube video fails publish.
    const badSocial = starterDesign();
    badSocial.email.content.splice(1, 0, {
      type: 'EmailSocialLinks',
      props: {
        id: 'soc-bad',
        display: 'Text only',
        iconTone: 'Dark',
        iconSize: 16,
        profiles: { x: 'javascript:alert(1)' },
        style: {},
      },
    });
    expect(validateEmailDesignDraft(badSocial).valid).toBe(false);

    const badVideo = starterDesign();
    badVideo.body.content.push({
      type: 'BodyVideo',
      props: { id: 'v-bad', url: 'javascript:alert(1)', thumbnail: '', title: 'Bad', style: {} },
    });
    expect(validateEmailDesignDraft(badVideo).valid).toBe(false);

    const nonYoutube = starterDesign();
    nonYoutube.body.content = [
      { type: 'BodyVideo', props: { id: 'v-vimeo', url: 'https://vimeo.com/123', thumbnail: '', title: 'V', style: {} } },
    ];
    expect(validateEmailDesignDraft(nonYoutube).valid).toBe(true);
    expect(validateEmailDesign(nonYoutube).issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'invalid_video_url' })]),
    );
  });

  it('rejects &nbsp;-only or hidden-only bodies, follows inlineContent precedence, and ignores hidden blank buttons', () => {
    // &nbsp;-only BodyText fails empty_body.
    const nbspOnly = starterDesign();
    nbspOnly.body.content = [
      { type: 'BodyText', props: { id: 'nb', html: '<p>&nbsp; &#160; &#8203;</p>', style: {} } },
    ];
    expect(validateEmailDesign(nbspOnly).issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'empty_body' })]),
    );

    // EmailText inlineContent takes precedence over plain text: empty inlineContent + non-empty text is empty.
    const inlineEmpty = starterDesign();
    inlineEmpty.body.content = [];
    inlineEmpty.email.content.splice(1, 0, {
      type: 'EmailText',
      props: { id: 'et-empty', text: 'Ignored fallback', inlineContent: { html: '<p>&nbsp;</p>' }, style: {} },
    });
    expect(validateEmailDesign(inlineEmpty).issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'empty_body' })]),
    );

    // Hidden header section text does NOT count as content, and a hidden blank button does NOT block.
    const hiddenHeader = starterDesign();
    hiddenHeader.email.root.props.showHeader = false;
    hiddenHeader.email.root.props.headerSectionId = 'hdr-hidden';
    hiddenHeader.email.content.unshift({
      type: 'EmailSection',
      props: {
        id: 'hdr-hidden',
        style: {},
        content: [
          { type: 'EmailText', props: { id: 'hdr-text', text: 'Hidden copy', style: {} } },
          { type: 'EmailButton', props: { id: 'hdr-btn', style: { url: '' } } },
        ],
      },
    });
    // With visible body content present, hidden blank button must NOT trigger blank_button_link.
    expect(validateEmailDesign(hiddenHeader).valid).toBe(true);
    // With body cleared, hidden header text must NOT satisfy empty_body.
    hiddenHeader.body.content = [];
    const emptyWithHidden = validateEmailDesign(hiddenHeader);
    expect(emptyWithHidden.issues.map((i) => i.code)).toContain('empty_body');
    expect(emptyWithHidden.issues.map((i) => i.code)).not.toContain('blank_button_link');

    // Missing subject and preheader report step-specific issues.
    const missingMeta = starterDesign();
    missingMeta.email.root.props.subject = '   ';
    missingMeta.email.root.props.preheader = '';
    expect(validateEmailDesign(missingMeta, 'email_3').issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'subject_required', stepId: 'email_3' }),
        expect.objectContaining({ code: 'preheader_required', stepId: 'email_3' }),
      ]),
    );

    // EmailText plain text `<hello>` is escaped by the renderer and counts as visible content.
    const angleBrackets = starterDesign();
    angleBrackets.body.content = [];
    angleBrackets.email.content.splice(1, 0, {
      type: 'EmailText',
      props: { id: 'et-angle', text: '<hello>', style: {} },
    });
    expect(validateEmailDesign(angleBrackets).valid).toBe(true);
  });

  it('requires absolute http(s)/mailto/tel links on EmailButton/EmailImage, keeps relative links in body, and marks https:pub.test unverified', () => {
    // EmailButton and EmailImage with relative `/subscribe/plan` fail with invalid_email_link (renderer throws on them).
    const relEmailBtn = starterDesign();
    relEmailBtn.email.content.splice(1, 0, {
      type: 'EmailButton',
      props: { id: 'eb1', style: { url: '/subscribe/plan', label: 'Upgrade' } },
    });
    expect(validateEmailDesign(relEmailBtn).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'invalid_email_link', path: 'email.blocks.eb1.style.url' }),
      ]),
    );

    const relEmailImg = starterDesign();
    relEmailImg.email.content.splice(1, 0, {
      type: 'EmailImage',
      props: { id: 'ei1', src: 'https://cdn.pub.test/hero.png', href: '/subscribe/plan', style: {} },
    });
    expect(validateEmailDesign(relEmailImg).issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'invalid_email_link', path: 'email.blocks.ei1.href' }),
      ]),
    );

    // Absolute mailto: on EmailButton and https:// on EmailImage pass.
    const absEmail = starterDesign();
    absEmail.email.content.splice(
      1,
      0,
      { type: 'EmailButton', props: { id: 'eb2', style: { url: 'mailto:hello@pub.test', label: 'Reply' } } },
      { type: 'EmailImage', props: { id: 'ei2', src: 'https://cdn.pub.test/hero.png', href: 'https://pub.test/plan', style: {} } },
    );
    expect(validateEmailDesign(absEmail).valid).toBe(true);

    // BodyButton & BodyText still support relative links (`/subscribe/plan`), and `https:pub.test` is `unverified`, never `internal`.
    const bodyLinks = starterDesign();
    bodyLinks.body.content = [
      { type: 'BodyText', props: { id: 'bt1', html: '<p><a href="/subscribe/plan">Plans</a></p>', style: {} } },
      { type: 'BodyButton', props: { id: 'bb1', label: 'Upgrade', href: '/subscribe/plan', style: {} } },
      { type: 'BodyButton', props: { id: 'bb2', label: 'External', href: 'https:pub.test', style: {} } },
    ];
    const bodyRes = validateEmailDesign(bodyLinks);
    expect(bodyRes.valid, JSON.stringify(bodyRes.issues)).toBe(true);
    expect(bodyRes.linkChecks).toEqual(
      expect.arrayContaining([
        { url: '/subscribe/plan', blockId: 'bt1', status: 'internal' },
        { url: '/subscribe/plan', blockId: 'bb1', status: 'internal' },
        { url: 'https:pub.test', blockId: 'bb2', status: 'unverified' },
      ]),
    );
  });
});

describe('the words that readers get', () => {
  it('has spaces only where the layout breaks', () => {
    expect(visibleRichText('<p>1 Ma<strong>i</strong><span style="x">n</span> St</p>')).toBe('1 Main St');
    expect(visibleRichText('<p>1</p><P>Main<br/>St</P><table><tr><td>2</td><td>b<!--[if mso]></td><td><![endif]-->c</td></tr></table><ul><li>d</li><li>e</li></ul>'))
      .toBe('1 Main St 2 b c d e');
    expect(visibleRichText('a<b>b</b><blockquote>c</blockquote><h2>d</h2>e<hr>f')).toBe('ab c d e f');
  });

  it('are those of a reader without a name', () => {
    expect(visiblePlainText('Hi {{ First_Name }}, {{first_name|you}}{{company}}')).toBe('Hi there, you');
    expect(visibleRichText('<p>&lt;b&gt; &amp;lt; {{first_name|a &amp; &lt;b}}</p>')).toBe('<b> &lt; a & <b');
    for (const nothing of ['\u200b', '\u00ad', '\u2060', '\u3164', '\u2800', '\u202e', '\u0007', ' \u00a0\ufeff'])
      expect([visiblePlainText(`{{first_name|${nothing}}} {{company}}`), visibleRichText(`<p>${nothing}</p>`)]).toEqual([nothing.trim() ? '' : 'there', '']);
    expect(visiblePlainText('1 Ma\u200bin\u00a0\n St')).toBe('1 Main St');
  });

  it('scans unclosed angle brackets in linear time', () => {
    const brackets = '<'.repeat(100_000);
    const start = performance.now();
    expect(visibleRichText(brackets)).toBe(brackets);
    expect(visibleRichText(`<p>hi</p>${brackets}`)).toBe(`hi ${brackets}`);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
