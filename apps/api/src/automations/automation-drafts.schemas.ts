import { z } from 'zod';
import { pageQuerySchema } from '../common/pagination.js';
import { EMAIL_STARTER_KEYS, WORKFLOW_STARTER_KEYS } from './workflow-starters.js';

/** Twice what the deepest allowed email needs. */
const MAX_NESTING = 64;

/** PostgreSQL can't store NUL characters or half of a surrogate pair. */
function isStorable(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return !value.includes('\0') && value.isWellFormed();
  if (value === null || typeof value !== 'object') return true;
  return depth < MAX_NESTING && Object.entries(value).every(([key, item]) => isStorable(key) && isStorable(item, depth + 1));
}
const body = <T extends z.ZodRawShape>(shape: T) =>
  z.strictObject(shape).refine((value) => isStorable(value), 'Remove unsupported characters or deeply nested content');

const expectedRevision = z.number().int().positive();
const name = z.string().trim().min(1, 'Enter a name').max(120);
const id = z.uuid().toLowerCase();

export const listAutomationsSchema = pageQuerySchema.strict();

export const createAutomationSchema = body({ name, starterKey: z.enum(WORKFLOW_STARTER_KEYS).optional() });
export type CreateAutomationInput = z.infer<typeof createAutomationSchema>;

export const renameAutomationSchema = body({ expectedRevision, name });
export type RenameAutomationInput = z.infer<typeof renameAutomationSchema>;

/** The graph itself is checked by validateDraftWorkflow, whose problems name the step. */
export const saveDraftSchema = body({ expectedRevision, graph: z.unknown() });
export type SaveDraftInput = z.infer<typeof saveDraftSchema>;

/** A whole design, or just the subject and preview text of the saved one. */
export const saveEmailSchema = body({
  expectedRevision,
  design: z.unknown().optional(),
  subject: z.string().trim().optional(),
  preheader: z.string().trim().optional(),
}).refine(
  ({ design, subject, preheader }) => (design !== undefined) !== (subject !== undefined || preheader !== undefined),
  'Send a design, or a subject and preview text',
);
export type SaveEmailInput = z.infer<typeof saveEmailSchema>;

const emailSourceSchema = z.discriminatedUnion('type', [
  // The id is from /options?kind=sent_emails. `variant` chooses the whole post or
  // its opening, and is needed when a paid post was sent in those two versions.
  z.strictObject({ type: z.literal('SENT_EMAIL'), id, variant: z.enum(['FULL', 'OPENING']).optional() }),
  z.strictObject({ type: z.literal('TEMPLATE'), id }),
  z.strictObject({ type: z.literal('STARTER'), id: z.enum(EMAIL_STARTER_KEYS) }),
  z.strictObject({ type: z.literal('AUTOMATION_EMAIL'), id }), // an emailRevisionId
]);
export type EmailSource = z.infer<typeof emailSourceSchema>;

export const copyEmailSchema = body({ expectedRevision, source: emailSourceSchema });
export type CopyEmailInput = z.infer<typeof copyEmailSchema>;

export const preflightSchema = body({ expectedRevision, intent: z.enum(['ACTIVATE', 'PUBLISH_CHANGES']) });
export type PreflightInput = z.infer<typeof preflightSchema>;
export type PreflightIntent = PreflightInput['intent'];

export const copyAutomationSchema = body({ expectedRevision });
export type CopyAutomationInput = z.infer<typeof copyAutomationSchema>;

export const activateAutomationSchema = body({
  expectedRevision,
  confirmationId: id,
  audience: z.enum(['FUTURE', 'INCLUDE_LAST_30_DAYS']),
  welcomePolicy: z.enum(['REPLACE', 'BOTH']).nullable().optional(),
});
export type ActivateAutomationInput = z.infer<typeof activateAutomationSchema>;

export const publishAutomationChangesSchema = body({
  expectedRevision,
  confirmationId: id,
  scope: z.enum(['NEW_ONLY', 'UNSENT_AND_NEW']),
  welcomePolicy: z.enum(['REPLACE', 'BOTH']).nullable().optional(),
});
export type PublishAutomationChangesInput = z.infer<typeof publishAutomationChangesSchema>;
