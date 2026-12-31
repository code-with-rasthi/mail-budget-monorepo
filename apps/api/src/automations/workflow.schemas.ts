import { z } from 'zod';
import { pageQuerySchema } from '../common/pagination.js';
import { isSafeUrl } from '../documents/safe-url.js';
import {
  MAX_TRACKED_LINK_LENGTH,
  eligibleLink,
} from '../email/email-events.service.js';
import { triggerEligibleLink } from './automation-engagement-triggers.js';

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

const uuid = () => z.uuid().toLowerCase();

export const stepIdSchema = z
  .string()
  .trim()
  .min(1, 'Step id is required')
  .max(64, 'Step id is too long')
  .regex(
    /^[a-zA-Z0-9_-]+$/,
    'Step id may contain only letters, numbers, hyphens and underscores',
  );

const localTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM time (00:00 to 23:59)');

export function isSelectableTrackedLink(value: string): boolean {
  const link = value.trim();
  return (
    link.length <= MAX_TRACKED_LINK_LENGTH &&
    isSafeUrl(link) &&
    eligibleLink(link) === link &&
    triggerEligibleLink(link) === link
  );
}

const safeTrackedUrlSchema = z
  .string()
  .trim()
  .max(MAX_TRACKED_LINK_LENGTH, `URL must be at most ${MAX_TRACKED_LINK_LENGTH} characters`)
  .refine(
    isSelectableTrackedLink,
    'Use a valid http(s) URL that is not an unsubscribe link',
  );

export const formFieldIdSchema = z.string().trim().min(1).max(100);

export const triggerSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('SIGNUP') }),
  z.strictObject({
    type: z.literal('FORM_SUBMITTED'),
    formId: uuid().nullable(),
    emailFieldId: formFieldIdSchema.nullable().optional(),
    consentFieldId: formFieldIdSchema.nullable().optional(),
  }),
  z.strictObject({ type: z.literal('SEGMENT_JOINED'), segmentId: uuid().nullable() }),
  z.strictObject({
    type: z.literal('LINK_CLICKED'),
    url: safeTrackedUrlSchema.nullable(),
    sendId: uuid().nullable().optional(),
    postId: uuid().nullable().optional(),
  }),
  z.strictObject({ type: z.literal('QUIET'), days: z.number().int().min(1).max(365) }),
  z.strictObject({ type: z.literal('SPECIAL_DATE'), occasion: z.literal('SIGNUP_ANNIVERSARY') }),
  z.strictObject({ type: z.literal('STARTS_PAYING'), planId: uuid().nullable() }),
  z.strictObject({ type: z.literal('STOPS_PAYING'), planId: uuid().nullable() }),
  z.strictObject({ type: z.literal('PAYMENT_PROBLEM') }),
  z.strictObject({ type: z.literal('FREE_OPEN_THRESHOLD'), count: z.number().int().min(1).max(100) }),
]);

export type WorkflowTrigger = z.infer<typeof triggerSchema>;
export type TriggerType = WorkflowTrigger['type'];

const audienceSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('EVERYONE') }),
  z.strictObject({ type: z.literal('SEGMENT'), segmentId: uuid().nullable() }),
]);

const reEntrySchema = z.enum(['ONCE', 'EVERY_TIME']);
const waitUnitSchema = z.enum(['HOUR', 'DAY', 'WEEK']);

const WAIT_UNIT_MAX = { HOUR: 8760, DAY: 365, WEEK: 52 } as const;

const checkRuleSchema = z.discriminatedUnion('type', [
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
  z.strictObject({ type: z.literal('PAID'), planId: uuid().nullable().optional() }),
  z.strictObject({ type: z.literal('IN_SEGMENT'), segmentId: uuid().nullable() }),
]);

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

const stepSchema = z
  .discriminatedUnion('type', [
    z.strictObject({
      id: stepIdSchema,
      type: z.literal('EMAIL'),
      emailRevisionId: uuid().nullable(),
      next: stepIdSchema.nullable(),
    }),
    waitStepSchema,
    z.strictObject({
      id: stepIdSchema,
      type: z.literal('CHECK'),
      rule: checkRuleSchema,
      yes: stepIdSchema.nullable(),
      no: stepIdSchema.nullable(),
    }),
    z.strictObject({
      id: stepIdSchema,
      type: z.literal('ADD_TAG'),
      tagId: uuid().nullable(),
      next: stepIdSchema.nullable(),
    }),
    z.strictObject({ id: stepIdSchema, type: z.literal('END') }),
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

export type WaitStep = z.infer<typeof waitStepSchema>;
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

export const optionsQuerySchema = pageQuerySchema
  .extend({
    // Names up to 120 UTF-8 characters plus UUID can exceed pageQuerySchema's 500-char cursor cap.
    cursor: z.string().max(2000).optional(),
    kind: z.enum([
      'forms',
      'plans',
      'tags',
      'segments',
      'sent_emails',
      'starters',
      'tracked_links',
    ]),
    search: z.string().trim().max(120).optional(),
    sendId: uuid().optional(),
    postId: uuid().optional(),
  })
  .strict();

export type OptionsQuery = z.infer<typeof optionsQuerySchema>;
