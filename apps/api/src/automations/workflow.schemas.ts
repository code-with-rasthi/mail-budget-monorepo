import { z } from 'zod';
import { pageQuerySchema } from '../common/pagination.js';
import { isSafeUrl } from '../documents/safe-url.js';

export const WORKFLOW_SCHEMA_VERSION = 1 as const;
export const MAX_WORKFLOW_STEPS = 100;
export const MAX_NESTED_CHECKS = 10;

export const WORKFLOW_DEFAULTS = {
  reEntry: 'ONCE',
  overlapPolicy: 'SKIP_OVERLAP',
  undoWindowSeconds: 30,
  billingHoldExpiryHours: 72,
  maxSteps: MAX_WORKFLOW_STEPS,
  maxNestedChecks: MAX_NESTED_CHECKS,
  previewTextRequired: true,
  quietDays: 30,
  freeOpenThreshold: 5,
} as const;

export const stepIdSchema = z
  .string()
  .trim()
  .min(1, 'Step id is required')
  .max(64, 'Step id is too long')
  .regex(
    /^[a-zA-Z0-9_-]+$/,
    'Step id may contain only letters, numbers, hyphens and underscores',
  );

export const localTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM time (00:00 to 23:59)');

/** Matches eligibleLink in email-events.service.ts: safe http(s) URL, never an unsubscribe link. */
export function isEligibleTrackedHttpUrl(value: string): boolean {
  const source = value.trim();
  if (!source || source.length > 2048 || !isSafeUrl(source)) return false;
  if (!/^https?:\/\/[^/\s]+/i.test(source)) return false;
  try {
    const parsed = new URL(source);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname)
      return false;
    return !/^\/(v1\/public\/)?unsubscribe(\/|$)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

export const safeTrackedUrlSchema = z
  .string()
  .trim()
  .max(2048, 'URL is too long')
  .refine(
    isEligibleTrackedHttpUrl,
    'Use a valid http(s) URL that is not an unsubscribe link',
  );

const formFieldIdSchema = z.string().trim().min(1).max(100);

export const triggerSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('SIGNUP') }),
  z.strictObject({
    type: z.literal('FORM_SUBMITTED'),
    formId: z.uuid().nullable(),
    emailFieldId: formFieldIdSchema.nullable().optional(),
    consentFieldId: formFieldIdSchema.nullable().optional(),
  }),
  z.strictObject({
    type: z.literal('SEGMENT_JOINED'),
    segmentId: z.uuid().nullable(),
  }),
  z.strictObject({
    type: z.literal('LINK_CLICKED'),
    url: safeTrackedUrlSchema.nullable(),
    sendId: z.uuid().nullable().optional(),
    postId: z.uuid().nullable().optional(),
  }),
  z.strictObject({
    type: z.literal('QUIET'),
    days: z.number().int().min(1).max(365),
  }),
  z.strictObject({
    type: z.literal('SPECIAL_DATE'),
    occasion: z.literal('SIGNUP_ANNIVERSARY'),
  }),
  z.strictObject({
    type: z.literal('STARTS_PAYING'),
    planId: z.uuid().nullable(),
  }),
  z.strictObject({
    type: z.literal('STOPS_PAYING'),
    planId: z.uuid().nullable(),
  }),
  z.strictObject({ type: z.literal('PAYMENT_PROBLEM') }),
  z.strictObject({
    type: z.literal('FREE_OPEN_THRESHOLD'),
    count: z.number().int().min(1).max(100),
  }),
]);

export type WorkflowTrigger = z.infer<typeof triggerSchema>;
export type TriggerType = WorkflowTrigger['type'];

export const audienceSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('EVERYONE') }),
  z.strictObject({
    type: z.literal('SEGMENT'),
    segmentId: z.uuid().nullable(),
  }),
]);
export type WorkflowAudience = z.infer<typeof audienceSchema>;

export const reEntrySchema = z.enum(['ONCE', 'EVERY_TIME']);
export type WorkflowReEntry = z.infer<typeof reEntrySchema>;

export const waitUnitSchema = z.enum(['HOUR', 'DAY', 'WEEK']);
export type WaitUnit = z.infer<typeof waitUnitSchema>;

export const WAIT_UNIT_MAX: Record<WaitUnit, number> = {
  HOUR: 8760,
  DAY: 365,
  WEEK: 52,
};

export const checkRuleSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('OPENED'),
    emailStepId: stepIdSchema.nullable(),
    waitStepId: stepIdSchema.nullable().optional(),
  }),
  z.strictObject({
    type: z.literal('CLICKED'),
    emailStepId: stepIdSchema.nullable(),
    linkUrl: safeTrackedUrlSchema.nullable().optional(),
    waitStepId: stepIdSchema.nullable().optional(),
  }),
  z.strictObject({
    type: z.literal('PAID'),
    planId: z.uuid().nullable().optional(),
  }),
  z.strictObject({
    type: z.literal('IN_SEGMENT'),
    segmentId: z.uuid().nullable(),
  }),
]);
export type CheckRule = z.infer<typeof checkRuleSchema>;

const emailStepSchema = z.strictObject({
  id: stepIdSchema,
  type: z.literal('EMAIL'),
  emailRevisionId: z.uuid().nullable(),
  next: stepIdSchema.nullable(),
});

const waitStepSchema = z.strictObject({
  id: stepIdSchema,
  type: z.literal('WAIT'),
  amount: z.number().int().min(1).max(WAIT_UNIT_MAX.HOUR),
  unit: waitUnitSchema,
  localTime: localTimeSchema.nullable().optional(),
  useReaderTimezone: z.boolean().optional(),
  skipWeekends: z.boolean().optional(),
  next: stepIdSchema.nullable(),
});

const checkStepSchema = z.strictObject({
  id: stepIdSchema,
  type: z.literal('CHECK'),
  rule: checkRuleSchema,
  yes: stepIdSchema.nullable(),
  no: stepIdSchema.nullable(),
});

const addTagStepSchema = z.strictObject({
  id: stepIdSchema,
  type: z.literal('ADD_TAG'),
  tagId: z.uuid().nullable(),
  next: stepIdSchema.nullable(),
});

const endStepSchema = z.strictObject({
  id: stepIdSchema,
  type: z.literal('END'),
});

export const stepSchema = z
  .discriminatedUnion('type', [
    emailStepSchema,
    waitStepSchema,
    checkStepSchema,
    addTagStepSchema,
    endStepSchema,
  ])
  .superRefine((step, ctx) => {
    if (step.type === 'WAIT' && step.amount > WAIT_UNIT_MAX[step.unit]) {
      ctx.addIssue({
        code: 'custom',
        path: ['amount'],
        message: `Wait amount for ${step.unit} must be at most ${WAIT_UNIT_MAX[step.unit]}`,
      });
    }
  });

export type EmailStep = z.infer<typeof emailStepSchema>;
export type WaitStep = z.infer<typeof waitStepSchema>;
export type CheckStep = z.infer<typeof checkStepSchema>;
export type AddTagStep = z.infer<typeof addTagStepSchema>;
export type EndStep = z.infer<typeof endStepSchema>;
export type WorkflowStep = z.infer<typeof stepSchema>;

export const workflowGraphSchema = z.strictObject({
  schemaVersion: z.literal(WORKFLOW_SCHEMA_VERSION),
  trigger: triggerSchema,
  audience: audienceSchema,
  reEntry: reEntrySchema,
  first: stepIdSchema.nullable(),
  steps: z.array(stepSchema),
});

export type WorkflowGraph = z.infer<typeof workflowGraphSchema>;

export const OPTION_KINDS = [
  'forms',
  'plans',
  'tags',
  'segments',
  'sent_emails',
  'starters',
  'tracked_links',
] as const;
export type OptionKind = (typeof OPTION_KINDS)[number];

export const optionsQuerySchema = pageQuerySchema.extend({
  kind: z.enum(OPTION_KINDS),
  search: z.string().trim().max(120).optional(),
  sendId: z.uuid().optional(),
  postId: z.uuid().optional(),
});
export type OptionsQuery = z.infer<typeof optionsQuerySchema>;
