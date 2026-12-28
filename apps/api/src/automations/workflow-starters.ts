import type { PuckBlock } from '../documents/puck-document.js';
import type { NewsletterDesign } from '../templates/template-design.js';
import {
  WORKFLOW_SCHEMA_VERSION,
  type TriggerType,
  type WorkflowGraph,
} from './workflow.schemas.js';

export const STARTER_VERSION = 1 as const;

export const WORKFLOW_STARTER_KEYS = [
  'welcome-new-readers',
  'thank-new-paid-readers',
  'win-back-quiet-readers',
  'turn-free-into-paid',
  'send-free-gift',
  'celebrate-one-year',
] as const;
export type WorkflowStarterKey = (typeof WORKFLOW_STARTER_KEYS)[number];

export const EMAIL_STARTER_KEYS = [
  'warm-welcome',
  'best-stories',
  'one-easy-question',
] as const;
export type EmailStarterKey = (typeof EMAIL_STARTER_KEYS)[number];

export interface StarterPublication {
  name: string;
  brandColor?: string | null;
  siteUrl?: string | null;
}

export interface StarterEmailDocument {
  id: string;
  stepId: string;
  starterVersion: typeof STARTER_VERSION;
  subject: string;
  preheader: string;
  design: NewsletterDesign;
}

export interface StarterAutomationFixture {
  key: WorkflowStarterKey;
  starterVersion: typeof STARTER_VERSION;
  name: string;
  description: string;
  requiresConfiguration: boolean;
  graph: WorkflowGraph;
  emails: Record<string, StarterEmailDocument>;
}

export interface StandaloneEmailStarterFixture {
  key: EmailStarterKey;
  starterVersion: typeof STARTER_VERSION;
  name: string;
  description: string;
  subject: string;
  preheader: string;
  design: NewsletterDesign;
}

export interface WorkflowStarterMeta {
  key: WorkflowStarterKey;
  name: string;
  description: string;
  triggerType: TriggerType;
  emailCount: number;
  requiresConfiguration: boolean;
}

export interface EmailStarterMeta {
  key: EmailStarterKey;
  name: string;
  description: string;
}

export const WORKFLOW_STARTER_META: readonly WorkflowStarterMeta[] = [
  {
    key: 'welcome-new-readers',
    name: 'Welcome new readers',
    description:
      'Greet new website subscribers over three emails on days 0, 2 and 5.',
    triggerType: 'SIGNUP',
    emailCount: 3,
    requiresConfiguration: false,
  },
  {
    key: 'thank-new-paid-readers',
    name: 'Thank new paid readers',
    description:
      'Send an immediate personal thank-you as soon as a reader starts paying.',
    triggerType: 'STARTS_PAYING',
    emailCount: 1,
    requiresConfiguration: false,
  },
  {
    key: 'win-back-quiet-readers',
    name: 'Win back quiet readers',
    description:
      'Check in after 30 quiet days and follow up once if they still do not open.',
    triggerType: 'QUIET',
    emailCount: 2,
    requiresConfiguration: false,
  },
  {
    key: 'turn-free-into-paid',
    name: 'Turn free readers into paid',
    description:
      'Invite engaged free readers to upgrade after five distinct opens, skipping anyone who already pays.',
    triggerType: 'FREE_OPEN_THRESHOLD',
    emailCount: 2,
    requiresConfiguration: false,
  },
  {
    key: 'send-free-gift',
    name: 'Send a free gift',
    description:
      'Deliver a publisher-configured gift link after a reader submits a chosen live form.',
    triggerType: 'FORM_SUBMITTED',
    emailCount: 1,
    requiresConfiguration: true,
  },
  {
    key: 'celebrate-one-year',
    name: 'Celebrate one year',
    description:
      'Send a warm anniversary note on a reader’s first signup anniversary.',
    triggerType: 'SPECIAL_DATE',
    emailCount: 1,
    requiresConfiguration: false,
  },
] as const;

export const EMAIL_STARTER_META: readonly EmailStarterMeta[] = [
  {
    key: 'warm-welcome',
    name: 'Warm welcome',
    description: 'A friendly first note explaining what you publish and when.',
  },
  {
    key: 'best-stories',
    name: 'Best stories',
    description: 'Point readers to the pieces that best show what you write.',
  },
  {
    key: 'one-easy-question',
    name: 'One easy question',
    description: 'Start a conversation by inviting readers to hit reply.',
  },
] as const;

// Deterministic fixture UUIDs replaced by persisted revision IDs when a draft is created.
const FIXTURE_EMAIL_IDS = {
  welcome1: '01900000-0000-7000-8000-000000000101',
  welcome2: '01900000-0000-7000-8000-000000000102',
  welcome3: '01900000-0000-7000-8000-000000000103',
  paid1: '01900000-0000-7000-8000-000000000201',
  quiet1: '01900000-0000-7000-8000-000000000301',
  quiet2: '01900000-0000-7000-8000-000000000302',
  upgrade1: '01900000-0000-7000-8000-000000000401',
  upgrade2: '01900000-0000-7000-8000-000000000402',
  gift1: '01900000-0000-7000-8000-000000000501',
  anniversary1: '01900000-0000-7000-8000-000000000601',
} as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function safeAccent(color?: string | null): string {
  return color && HEX_COLOR.test(color) ? color : '#2F5BEA';
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function safeSiteUrl(siteUrl?: string | null): string | null {
  if (!siteUrl) return null;
  try {
    const parsed = new URL(siteUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

function headingBlock(id: string, text: string): PuckBlock {
  return {
    type: 'BodyHeading',
    props: {
      id,
      level: 'h2',
      html: `<p>${escapeHtml(text)}</p>`,
      style: { padding: 8, color: '#162638', fontSize: 26, lineHeight: 1.25 },
    },
  };
}

function textBlock(id: string, paragraphs: string[]): PuckBlock {
  return {
    type: 'BodyText',
    props: {
      id,
      html: paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join(''),
      style: { padding: 8, color: '#29334A', fontSize: 16, lineHeight: 1.6 },
    },
  };
}

function buttonBlock(
  id: string,
  label: string,
  href: string,
  accent: string,
): PuckBlock {
  return {
    type: 'BodyButton',
    props: {
      id,
      label,
      href,
      style: {
        padding: 12,
        background: accent,
        color: '#FFFFFF',
        radius: 6,
        align: 'left',
      },
    },
  };
}

function buildDesign(input: {
  name: string;
  publicationName: string;
  subject: string;
  preheader: string;
  bodyBlocks: PuckBlock[];
}): NewsletterDesign {
  return {
    name: input.name,
    body: {
      root: { props: {} },
      content: input.bodyBlocks,
    },
    email: {
      root: {
        props: {
          subject: input.subject,
          preheader: input.preheader,
        },
      },
      content: [
        {
          type: 'EmailHeader',
          props: {
            id: 'auto-header',
            text: input.publicationName,
            style: { padding: 20, align: 'left', fontSize: 18, weight: 'Bold' },
          },
        },
        {
          type: 'EmailArticleBody',
          props: {
            id: 'auto-body',
            showTitle: false,
            showMeta: false,
            style: { padding: 24 },
          },
        },
        {
          type: 'EmailFooter',
          props: {
            id: 'auto-footer',
            text: `You’re receiving this email because you subscribed to ${input.publicationName}.`,
            unsubscribeLabel: 'Unsubscribe',
            unsubscribeUrl: '{{unsubscribe_url}}',
            style: {
              padding: 24,
              background: '#F7F8FA',
              color: '#5B6472',
              fontSize: 13,
              align: 'center',
            },
          },
        },
      ],
    },
  };
}

function makeStepEmail(
  id: string,
  stepId: string,
  name: string,
  publication: StarterPublication,
  subject: string,
  preheader: string,
  bodyBlocks: PuckBlock[],
): StarterEmailDocument {
  return {
    id,
    stepId,
    starterVersion: STARTER_VERSION,
    subject,
    preheader,
    design: buildDesign({
      name,
      publicationName: publication.name,
      subject,
      preheader,
      bodyBlocks,
    }),
  };
}

export function createEmailStarter(
  key: EmailStarterKey,
  publication: StarterPublication,
): StandaloneEmailStarterFixture {
  const pub = publication.name.trim() || 'Our publication';
  const accent = safeAccent(publication.brandColor);
  const site = safeSiteUrl(publication.siteUrl);

  switch (key) {
    case 'warm-welcome': {
      const subject = `Welcome to ${pub}, {{first_name}}`;
      const preheader = `Glad you’re here. Here’s what you can expect from ${pub}.`;
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Warm welcome',
        description: EMAIL_STARTER_META[0].description,
        subject,
        preheader,
        design: buildDesign({
          name: 'Warm welcome',
          publicationName: pub,
          subject,
          preheader,
          bodyBlocks: [
            headingBlock('ww-heading', `Welcome to ${pub}`),
            textBlock('ww-body', [
              'Hi {{first_name}},',
              `Thanks for joining ${pub}. We write thoughtful, practical issues you can read in a few minutes.`,
              'Move this email to your primary inbox so future issues are easy to find, and reply any time if you have a question.',
              `The ${pub} team`,
            ]),
          ],
        }),
      };
    }
    case 'best-stories': {
      const subject = `Reader favorites from ${pub}`;
      const preheader = `A few pieces new readers often start with.`;
      const blocks: PuckBlock[] = [
        headingBlock('bs-heading', 'Where to start'),
        textBlock('bs-body', [
          'Hi {{first_name}},',
          `If you’re new to ${pub}, here is a quick note on how to get the most out of our archive.`,
          'Browse recent issues to see the topics readers talk about most, and bookmark the ones worth revisiting.',
        ]),
      ];
      if (site) {
        blocks.push(buttonBlock('bs-cta', `Visit ${pub}`, site, accent));
      }
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Best stories',
        description: EMAIL_STARTER_META[1].description,
        subject,
        preheader,
        design: buildDesign({
          name: 'Best stories',
          publicationName: pub,
          subject,
          preheader,
          bodyBlocks: blocks,
        }),
      };
    }
    case 'one-easy-question': {
      const subject = `One quick question for you, {{first_name}}`;
      const preheader = `Hit reply and tell us what you want to read next.`;
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'One easy question',
        description: EMAIL_STARTER_META[2].description,
        subject,
        preheader,
        design: buildDesign({
          name: 'One easy question',
          publicationName: pub,
          subject,
          preheader,
          bodyBlocks: [
            headingBlock('oeq-heading', 'What brought you here?'),
            textBlock('oeq-body', [
              'Hi {{first_name}},',
              `We shape future issues of ${pub} around what readers are actually working through.`,
              'Hit reply and share one question or topic you would like us to cover next. We read every answer.',
              `Thanks,\n${pub}`,
            ]),
          ],
        }),
      };
    }
  }
}

export function createWorkflowStarter(
  key: WorkflowStarterKey,
  publication: StarterPublication,
): StarterAutomationFixture {
  const pub = publication.name.trim() || 'Our publication';
  const accent = safeAccent(publication.brandColor);
  const site = safeSiteUrl(publication.siteUrl);

  switch (key) {
    case 'welcome-new-readers': {
      const s1 = createEmailStarter('warm-welcome', publication);
      const s2 = createEmailStarter('best-stories', publication);
      const s3 = createEmailStarter('one-easy-question', publication);
      const e1: StarterEmailDocument = {
        id: FIXTURE_EMAIL_IDS.welcome1,
        stepId: 'email_1',
        starterVersion: STARTER_VERSION,
        subject: s1.subject,
        preheader: s1.preheader,
        design: s1.design,
      };
      const e2: StarterEmailDocument = {
        id: FIXTURE_EMAIL_IDS.welcome2,
        stepId: 'email_2',
        starterVersion: STARTER_VERSION,
        subject: s2.subject,
        preheader: s2.preheader,
        design: s2.design,
      };
      const e3: StarterEmailDocument = {
        id: FIXTURE_EMAIL_IDS.welcome3,
        stepId: 'email_3',
        starterVersion: STARTER_VERSION,
        subject: s3.subject,
        preheader: s3.preheader,
        design: s3.design,
      };
      const graph: WorkflowGraph = {
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        trigger: { type: 'SIGNUP' },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'email_1',
        steps: [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: e1.id, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 2, unit: 'DAY', next: 'email_2' },
          { id: 'email_2', type: 'EMAIL', emailRevisionId: e2.id, next: 'wait_2' },
          { id: 'wait_2', type: 'WAIT', amount: 3, unit: 'DAY', next: 'email_3' },
          { id: 'email_3', type: 'EMAIL', emailRevisionId: e3.id, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Welcome new readers',
        description: WORKFLOW_STARTER_META[0].description,
        requiresConfiguration: false,
        graph,
        emails: { email_1: e1, email_2: e2, email_3: e3 },
      };
    }

    case 'thank-new-paid-readers': {
      const e1 = makeStepEmail(
        FIXTURE_EMAIL_IDS.paid1,
        'email_1',
        'Thank new paid readers',
        publication,
        `Thank you for supporting ${pub}`,
        `Your paid membership is active—here’s what is included.`,
        [
          headingBlock('paid-h1', 'Thank you for becoming a paid reader'),
          textBlock('paid-p1', [
            'Hi {{first_name}},',
            `Thank you for supporting ${pub}. Reader subscriptions make this publication possible.`,
            'You now have full access to paid issues and our archive. Reply any time if you need help with your membership.',
            `With thanks,\nThe ${pub} team`,
          ]),
        ],
      );
      const graph: WorkflowGraph = {
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        trigger: { type: 'STARTS_PAYING', planId: null },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'email_1',
        steps: [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: e1.id, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Thank new paid readers',
        description: WORKFLOW_STARTER_META[1].description,
        requiresConfiguration: false,
        graph,
        emails: { email_1: e1 },
      };
    }

    case 'win-back-quiet-readers': {
      const e1 = makeStepEmail(
        FIXTURE_EMAIL_IDS.quiet1,
        'email_1',
        'Quiet reader check-in',
        publication,
        `Still enjoying ${pub}, {{first_name}}?`,
        `A quick check-in after a quiet month.`,
        [
          headingBlock('quiet-h1', 'We haven’t seen you in a little while'),
          textBlock('quiet-p1', [
            'Hi {{first_name}},',
            `It looks like you haven’t opened our recent emails from ${pub}.`,
            'If you’d still like to hear from us, just open this note or hit reply and let us know what topics would be most useful right now.',
          ]),
        ],
      );
      const e2 = makeStepEmail(
        FIXTURE_EMAIL_IDS.quiet2,
        'email_2',
        'Quiet reader follow-up',
        publication,
        `One last check-in from ${pub}`,
        `We’ll stop sending these reminders after today.`,
        [
          headingBlock('quiet-h2', 'We’ll keep things quiet'),
          textBlock('quiet-p2', [
            'Hi {{first_name}},',
            `This is the last check-in in this series. Your regular subscription to ${pub} stays active unless you choose to unsubscribe below.`,
            'You are always welcome back whenever you have a few spare minutes to read.',
          ]),
        ],
      );
      const graph: WorkflowGraph = {
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        trigger: { type: 'QUIET', days: 30 },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'email_1',
        steps: [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: e1.id, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 7, unit: 'DAY', next: 'check_1' },
          {
            id: 'check_1',
            type: 'CHECK',
            rule: { type: 'OPENED', emailStepId: 'email_1', waitStepId: 'wait_1' },
            yes: null,
            no: 'email_2',
          },
          { id: 'email_2', type: 'EMAIL', emailRevisionId: e2.id, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Win back quiet readers',
        description: WORKFLOW_STARTER_META[2].description,
        requiresConfiguration: false,
        graph,
        emails: { email_1: e1, email_2: e2 },
      };
    }

    case 'turn-free-into-paid': {
      const e1Blocks: PuckBlock[] = [
        headingBlock('up-h1', `Go deeper with a paid ${pub} membership`),
        textBlock('up-p1', [
          'Hi {{first_name}},',
          `You’ve read several recent issues of ${pub}—thank you for spending time with our work.`,
          'If you’d like full access to paid editions and the complete archive, consider upgrading to a paid plan.',
        ]),
      ];
      if (site) {
        e1Blocks.push(buttonBlock('up-cta-1', 'See paid plans', site, accent));
      }
      const e2Blocks: PuckBlock[] = [
        headingBlock('up-h2', 'Support independent writing'),
        textBlock('up-p2', [
          'Hi {{first_name}},',
          `Paid readers keep ${pub} independent and unlock every full-length issue.`,
          'Reply to this email if you have any questions about what is included.',
        ]),
      ];
      if (site) {
        e2Blocks.push(buttonBlock('up-cta-2', 'Upgrade your membership', site, accent));
      }
      const e1 = makeStepEmail(
        FIXTURE_EMAIL_IDS.upgrade1,
        'email_1',
        'Paid membership invite',
        publication,
        `Get full access to ${pub}`,
        `Thanks for reading—here’s what paid members receive.`,
        e1Blocks,
      );
      const e2 = makeStepEmail(
        FIXTURE_EMAIL_IDS.upgrade2,
        'email_2',
        'Paid membership follow-up',
        publication,
        `Ready to unlock every issue of ${pub}?`,
        `A quick reminder of what comes with a paid plan.`,
        e2Blocks,
      );
      // Checks PAID before each promotional email so upgraded readers exit immediately (§1).
      const graph: WorkflowGraph = {
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        trigger: { type: 'FREE_OPEN_THRESHOLD', count: 5 },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'check_free_1',
        steps: [
          {
            id: 'check_free_1',
            type: 'CHECK',
            rule: { type: 'PAID', planId: null },
            yes: null,
            no: 'email_1',
          },
          { id: 'email_1', type: 'EMAIL', emailRevisionId: e1.id, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 4, unit: 'DAY', next: 'check_free_2' },
          {
            id: 'check_free_2',
            type: 'CHECK',
            rule: { type: 'PAID', planId: null },
            yes: null,
            no: 'email_2',
          },
          { id: 'email_2', type: 'EMAIL', emailRevisionId: e2.id, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Turn free readers into paid',
        description: WORKFLOW_STARTER_META[3].description,
        requiresConfiguration: false,
        graph,
        emails: { email_1: e1, email_2: e2 },
      };
    }

    case 'send-free-gift': {
      // Intentionally unconfigured formId and blank CTA href: publisher must configure both (§1).
      const e1 = makeStepEmail(
        FIXTURE_EMAIL_IDS.gift1,
        'email_1',
        'Deliver your free gift',
        publication,
        `Here’s your free gift from ${pub}`,
        `Open this email to download the resource you requested.`,
        [
          headingBlock('gift-h1', 'Your resource is ready'),
          textBlock('gift-p1', [
            'Hi {{first_name}},',
            `Thanks for filling out our form on ${pub}. Use the button below to access your free gift.`,
          ]),
          buttonBlock('gift-cta', 'Get your free gift', '', accent),
        ],
      );
      const graph: WorkflowGraph = {
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        trigger: {
          type: 'FORM_SUBMITTED',
          formId: null,
          emailFieldId: null,
          consentFieldId: null,
        },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'email_1',
        steps: [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: e1.id, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Send a free gift',
        description: WORKFLOW_STARTER_META[4].description,
        requiresConfiguration: true,
        graph,
        emails: { email_1: e1 },
      };
    }

    case 'celebrate-one-year': {
      const e1 = makeStepEmail(
        FIXTURE_EMAIL_IDS.anniversary1,
        'email_1',
        'One-year anniversary',
        publication,
        `One year with ${pub}`,
        `Thank you for reading with us over the past year.`,
        [
          headingBlock('anniv-h1', 'Happy one-year anniversary'),
          textBlock('anniv-p1', [
            'Hi {{first_name}},',
            `A year ago today you subscribed to ${pub}. Thank you for reading along with us.`,
            'Reply and tell us your favorite issue from the past year—we would love to hear from you.',
            `Warmly,\nThe ${pub} team`,
          ]),
        ],
      );
      const graph: WorkflowGraph = {
        schemaVersion: WORKFLOW_SCHEMA_VERSION,
        trigger: { type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'email_1',
        steps: [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: e1.id, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
      return {
        key,
        starterVersion: STARTER_VERSION,
        name: 'Celebrate one year',
        description: WORKFLOW_STARTER_META[5].description,
        requiresConfiguration: false,
        graph,
        emails: { email_1: e1 },
      };
    }
  }
}
