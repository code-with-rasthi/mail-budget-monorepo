import type { PuckBlock } from '../documents/puck-document.js';
import { escapeHtml } from '../email/subscriber-mailer.js';
import type { NewsletterDesign } from '../templates/template-design.js';
import {
  WORKFLOW_SCHEMA_VERSION,
  type TriggerType,
  type WorkflowGraph,
  type WorkflowStep,
  type WorkflowTrigger,
} from './workflow.schemas.js';

export const STARTER_VERSION = 1 as const;
const PLAN_PATH = '/subscribe/plan';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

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

export const WORKFLOW_STARTER_META: readonly {
  key: WorkflowStarterKey;
  name: string;
  description: string;
  triggerType: TriggerType;
  emailCount: number;
  requiresConfiguration: boolean;
}[] = [
  { key: 'welcome-new-readers', name: 'Welcome new readers', description: 'Greet new website subscribers over three emails on days 0, 2 and 5.', triggerType: 'SIGNUP', emailCount: 3, requiresConfiguration: false },
  { key: 'thank-new-paid-readers', name: 'Thank new paid readers', description: 'Send an immediate personal thank-you as soon as a reader starts paying.', triggerType: 'STARTS_PAYING', emailCount: 1, requiresConfiguration: false },
  { key: 'win-back-quiet-readers', name: 'Win back quiet readers', description: 'Check in after 30 quiet days and follow up once if they still do not open.', triggerType: 'QUIET', emailCount: 2, requiresConfiguration: false },
  { key: 'turn-free-into-paid', name: 'Turn free readers into paid', description: 'Invite engaged free readers to upgrade after five distinct opens, skipping anyone who already pays.', triggerType: 'FREE_OPEN_THRESHOLD', emailCount: 2, requiresConfiguration: false },
  { key: 'send-free-gift', name: 'Send a free gift', description: 'Deliver a publisher-configured gift link after a reader submits a chosen live form.', triggerType: 'FORM_SUBMITTED', emailCount: 1, requiresConfiguration: true },
  { key: 'celebrate-one-year', name: 'Celebrate one year', description: 'Send a warm anniversary note on a reader’s first signup anniversary.', triggerType: 'SPECIAL_DATE', emailCount: 1, requiresConfiguration: false },
];

export const EMAIL_STARTER_META: readonly {
  key: EmailStarterKey;
  name: string;
  description: string;
}[] = [
  { key: 'warm-welcome', name: 'Warm welcome', description: 'A friendly first note explaining what you publish and when.' },
  { key: 'best-stories', name: 'Best stories', description: 'Point readers to the pieces that best show what you write.' },
  { key: 'one-easy-question', name: 'One easy question', description: 'Start a conversation by inviting readers to hit reply.' },
];

const IDS = {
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

const safeAccent = (color?: string | null) => (color && HEX_COLOR.test(color) ? color : '#2F5BEA');
const starterGraph = (trigger: WorkflowTrigger, first: string, steps: WorkflowStep[]): WorkflowGraph => ({
  schemaVersion: WORKFLOW_SCHEMA_VERSION,
  trigger,
  audience: { type: 'EVERYONE' },
  reEntry: 'ONCE',
  first,
  steps,
});

function safeSiteOrigin(siteUrl?: string | null): URL | null {
  if (!siteUrl) return null;
  try {
    const parsed = new URL(siteUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null;
  } catch {
    return null;
  }
}

type CopySpec = {
  name: string;
  subject: string;
  preheader: string;
  heading: string;
  paragraphs: string[];
  cta?: { label: string; href: string };
  prefix: string;
};

function buildDesign(spec: CopySpec, publicationName: string, accent: string): NewsletterDesign {
  const blocks: PuckBlock[] = [
    { type: 'BodyHeading', props: { id: `${spec.prefix}-h`, level: 'h2', html: `<p>${escapeHtml(spec.heading)}</p>`, style: { padding: 8, color: '#162638', fontSize: 26, lineHeight: 1.25 } } },
    { type: 'BodyText', props: { id: `${spec.prefix}-p`, html: spec.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join(''), style: { padding: 8, color: '#29334A', fontSize: 16, lineHeight: 1.6 } } },
  ];
  if (spec.cta) {
    blocks.push({
      type: 'BodyButton',
      props: { id: `${spec.prefix}-cta`, label: spec.cta.label, href: spec.cta.href, style: { padding: 12, background: accent, color: '#FFFFFF', radius: 6, align: 'left' } },
    });
  }
  return {
    name: spec.name,
    body: { root: { props: {} }, content: blocks },
    email: {
      root: { props: { subject: spec.subject, preheader: spec.preheader } },
      content: [
        { type: 'EmailHeader', props: { id: 'auto-header', text: publicationName, style: { padding: 20, align: 'left', fontSize: 18, weight: 'Bold' } } },
        { type: 'EmailArticleBody', props: { id: 'auto-body', showTitle: false, showMeta: false, style: { padding: 24 } } },
        {
          type: 'EmailFooter',
          props: {
            id: 'auto-footer',
            text: `You’re receiving this email because you subscribed to ${publicationName}.`,
            unsubscribeLabel: 'Unsubscribe',
            unsubscribeUrl: '{{unsubscribe_url}}',
            style: { padding: 24, background: '#F7F8FA', color: '#5B6472', fontSize: 13, align: 'center' },
          },
        },
      ],
    },
  };
}

export function createEmailStarter(key: EmailStarterKey, publication: StarterPublication) {
  const pub = publication.name.trim() || 'Our publication';
  const accent = safeAccent(publication.brandColor);
  const site = safeSiteOrigin(publication.siteUrl);

  const specs: Record<EmailStarterKey, CopySpec & { description: string }> = {
    'warm-welcome': {
      name: 'Warm welcome',
      description: EMAIL_STARTER_META[0].description,
      subject: `Welcome to ${pub}, {{first_name}}`,
      preheader: `Glad you’re here. Here’s what you can expect from ${pub}.`,
      heading: `Welcome to ${pub}`,
      paragraphs: ['Hi {{first_name}},', `Thanks for joining ${pub}. We write thoughtful, practical issues you can read in a few minutes.`, 'Move this email to your primary inbox so future issues are easy to find, and reply any time if you have a question.', `The ${pub} team`],
      prefix: 'ww',
    },
    'best-stories': {
      name: 'Best stories',
      description: EMAIL_STARTER_META[1].description,
      subject: `Reader favorites from ${pub}`,
      preheader: 'A few pieces new readers often start with.',
      heading: 'Where to start',
      paragraphs: ['Hi {{first_name}},', `If you’re new to ${pub}, here is a quick note on how to get the most out of our archive.`, 'Browse recent issues to see the topics readers talk about most, and bookmark the ones worth revisiting.'],
      cta: site ? { label: `Visit ${pub}`, href: site.toString() } : undefined,
      prefix: 'bs',
    },
    'one-easy-question': {
      name: 'One easy question',
      description: EMAIL_STARTER_META[2].description,
      subject: 'One quick question for you, {{first_name}}',
      preheader: 'Hit reply and tell us what you want to read next.',
      heading: 'What brought you here?',
      paragraphs: ['Hi {{first_name}},', `We shape future issues of ${pub} around what readers are actually working through.`, 'Hit reply and share one question or topic you would like us to cover next. We read every answer.', `Thanks,\n${pub}`],
      prefix: 'oeq',
    },
  };

  const s = specs[key];
  return {
    key,
    starterVersion: STARTER_VERSION,
    name: s.name,
    description: s.description,
    subject: s.subject,
    preheader: s.preheader,
    design: buildDesign(s, pub, accent),
  };
}

export function createWorkflowStarter(key: WorkflowStarterKey, publication: StarterPublication) {
  const pub = publication.name.trim() || 'Our publication';
  const accent = safeAccent(publication.brandColor);
  const site = safeSiteOrigin(publication.siteUrl);
  const planHref = site ? new URL(PLAN_PATH, site.origin).toString() : '';

  const stepEmail = (id: string, stepId: string, spec: CopySpec) => ({
    id,
    stepId,
    starterVersion: STARTER_VERSION,
    subject: spec.subject,
    preheader: spec.preheader,
    design: buildDesign(spec, pub, accent),
  });

  const wrap = (idx: number, graph: WorkflowGraph, emails: Record<string, ReturnType<typeof stepEmail>>) => ({
    key,
    starterVersion: STARTER_VERSION,
    name: WORKFLOW_STARTER_META[idx].name,
    description: WORKFLOW_STARTER_META[idx].description,
    requiresConfiguration: WORKFLOW_STARTER_META[idx].requiresConfiguration,
    graph,
    emails,
  });

  switch (key) {
    case 'welcome-new-readers': {
      const fromStandalone = (k: EmailStarterKey, id: string, stepId: string) => {
        const s = createEmailStarter(k, publication);
        return { id, stepId, starterVersion: STARTER_VERSION, subject: s.subject, preheader: s.preheader, design: s.design };
      };
      return wrap(
        0,
        starterGraph({ type: 'SIGNUP' }, 'email_1', [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: IDS.welcome1, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 2, unit: 'DAY', next: 'email_2' },
          { id: 'email_2', type: 'EMAIL', emailRevisionId: IDS.welcome2, next: 'wait_2' },
          { id: 'wait_2', type: 'WAIT', amount: 3, unit: 'DAY', next: 'email_3' },
          { id: 'email_3', type: 'EMAIL', emailRevisionId: IDS.welcome3, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ]),
        {
          email_1: fromStandalone('warm-welcome', IDS.welcome1, 'email_1'),
          email_2: fromStandalone('best-stories', IDS.welcome2, 'email_2'),
          email_3: fromStandalone('one-easy-question', IDS.welcome3, 'email_3'),
        },
      );
    }

    case 'thank-new-paid-readers':
      return wrap(
        1,
        starterGraph({ type: 'STARTS_PAYING', planId: null }, 'email_1', [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: IDS.paid1, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ]),
        {
          email_1: stepEmail(IDS.paid1, 'email_1', {
            name: 'Thank new paid readers',
            subject: `Thank you for supporting ${pub}`,
            preheader: 'Your paid membership is active—here’s what is included.',
            heading: 'Thank you for becoming a paid reader',
            paragraphs: ['Hi {{first_name}},', `Thank you for supporting ${pub}. Reader subscriptions make this publication possible.`, 'You now have full access to paid issues and our archive. Reply any time if you need help with your membership.', `With thanks,\nThe ${pub} team`],
            prefix: 'paid',
          }),
        },
      );

    case 'win-back-quiet-readers':
      return wrap(
        2,
        starterGraph({ type: 'QUIET', days: 30 }, 'email_1', [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: IDS.quiet1, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 7, unit: 'DAY', next: 'check_1' },
          { id: 'check_1', type: 'CHECK', rule: { type: 'OPENED', emailStepId: 'email_1', waitStepId: 'wait_1' }, yes: null, no: 'email_2' },
          { id: 'email_2', type: 'EMAIL', emailRevisionId: IDS.quiet2, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ]),
        {
          email_1: stepEmail(IDS.quiet1, 'email_1', {
            name: 'Quiet reader check-in',
            subject: `Still enjoying ${pub}, {{first_name}}?`,
            preheader: 'A quick check-in after a quiet month.',
            heading: 'We haven’t seen you in a little while',
            paragraphs: ['Hi {{first_name}},', `It looks like you haven’t opened our recent emails from ${pub}.`, 'If you’d still like to hear from us, just open this note or hit reply and let us know what topics would be most useful right now.'],
            prefix: 'quiet1',
          }),
          email_2: stepEmail(IDS.quiet2, 'email_2', {
            name: 'Quiet reader follow-up',
            subject: `One last check-in from ${pub}`,
            preheader: 'We’ll stop sending these reminders after today.',
            heading: 'We’ll keep things quiet',
            paragraphs: ['Hi {{first_name}},', `This is the last check-in in this series. Your regular subscription to ${pub} stays active unless you choose to unsubscribe below.`, 'You are always welcome back whenever you have a few spare minutes to read.'],
            prefix: 'quiet2',
          }),
        },
      );

    case 'turn-free-into-paid':
      // Checks PAID before each promotional email; CTAs point to /subscribe/plan (or blank requiring config).
      return wrap(
        3,
        starterGraph({ type: 'FREE_OPEN_THRESHOLD', count: 5 }, 'check_free_1', [
          { id: 'check_free_1', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: null, no: 'email_1' },
          { id: 'email_1', type: 'EMAIL', emailRevisionId: IDS.upgrade1, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 4, unit: 'DAY', next: 'check_free_2' },
          { id: 'check_free_2', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: null, no: 'email_2' },
          { id: 'email_2', type: 'EMAIL', emailRevisionId: IDS.upgrade2, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ]),
        {
          email_1: stepEmail(IDS.upgrade1, 'email_1', {
            name: 'Paid membership invite',
            subject: `Get full access to ${pub}`,
            preheader: 'Thanks for reading—here’s what paid members receive.',
            heading: `Go deeper with a paid ${pub} membership`,
            paragraphs: ['Hi {{first_name}},', `You’ve read several recent issues of ${pub}—thank you for spending time with our work.`, 'If you’d like full access to paid editions and the complete archive, consider upgrading to a paid plan.'],
            cta: { label: 'See paid plans', href: planHref },
            prefix: 'up1',
          }),
          email_2: stepEmail(IDS.upgrade2, 'email_2', {
            name: 'Paid membership follow-up',
            subject: `Ready to unlock every issue of ${pub}?`,
            preheader: 'A quick reminder of what comes with a paid plan.',
            heading: 'Support independent writing',
            paragraphs: ['Hi {{first_name}},', `Paid readers keep ${pub} independent and unlock every full-length issue.`, 'Reply to this email if you have any questions about what is included.'],
            cta: { label: 'Upgrade your membership', href: planHref },
            prefix: 'up2',
          }),
        },
      );

    case 'send-free-gift':
      return wrap(
        4,
        starterGraph({ type: 'FORM_SUBMITTED', formId: null, emailFieldId: null, consentFieldId: null }, 'email_1', [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: IDS.gift1, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ]),
        {
          email_1: stepEmail(IDS.gift1, 'email_1', {
            name: 'Deliver your free gift',
            subject: `Here’s your free gift from ${pub}`,
            preheader: 'Open this email to download the resource you requested.',
            heading: 'Your resource is ready',
            paragraphs: ['Hi {{first_name}},', `Thanks for filling out our form on ${pub}. Use the button below to access your free gift.`],
            cta: { label: 'Get your free gift', href: '' },
            prefix: 'gift',
          }),
        },
      );

    case 'celebrate-one-year':
      return wrap(
        5,
        starterGraph({ type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' }, 'email_1', [
          { id: 'email_1', type: 'EMAIL', emailRevisionId: IDS.anniversary1, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ]),
        {
          email_1: stepEmail(IDS.anniversary1, 'email_1', {
            name: 'One-year anniversary',
            subject: `One year with ${pub}`,
            preheader: 'Thank you for reading with us over the past year.',
            heading: 'Happy one-year anniversary',
            paragraphs: ['Hi {{first_name}},', `A year ago today you subscribed to ${pub}. Thank you for reading along with us.`, 'Reply and tell us your favorite issue from the past year—we would love to hear from you.', `Warmly,\nThe ${pub} team`],
            prefix: 'anniv',
          }),
        },
      );
  }
}
