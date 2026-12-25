import { z } from 'zod';
import {
  SegmentType,
  SubscriberSource,
  SubscriberStatus,
  SubscriberTier,
} from '../generated/prisma/enums.js';

const comparison = z.enum(['is', 'isNot']);
const presence = z.enum(['present', 'missing']);
const numeric = z.enum(['gt', 'gte', 'eq', 'lt', 'lte']);
const trimmed = z
  .string()
  .trim()
  .refine((value) => !value.includes('\0'), 'Invalid character');
const text = trimmed.min(1).max(1000);
const days = z.int().min(1).max(3650);
const windowDays = days.optional();
const rates = z.enum(['openRate', 'clickRate', 'clickToOpenRate']);
const strings = z.enum(['email', 'name', 'acquisition', 'region', 'city']);

// Check the editor's condition shapes here. Publication-specific references
// (posts and custom fields) will be resolved by the rule evaluator.
const condition = z.union([
  z.strictObject({
    field: z.literal('status'),
    operator: comparison,
    value: z.enum(SubscriberStatus),
  }),
  z.strictObject({
    field: z.literal('source'),
    operator: comparison,
    value: z.enum(SubscriberSource),
  }),
  z.strictObject({
    field: z.literal('tier'),
    operator: comparison,
    value: z.enum(SubscriberTier),
  }),
  z.strictObject({
    field: strings,
    operator: comparison.or(z.enum(['contains', 'doesNotContain'])),
    value: text,
  }),
  z.strictObject({
    field: z.literal('country'),
    operator: comparison,
    value: text,
  }),
  z.strictObject({
    field: z.literal('country'),
    operator: z.literal('oneOf'),
    value: z.array(text).min(1).max(20),
  }),
  z.strictObject({
    field: strings.or(rates).or(z.enum(['tag', 'country'])),
    operator: presence,
  }),
  z.strictObject({
    field: z.literal('tag'),
    operator: z.enum(['has', 'lacks']),
    value: text,
  }),
  z.strictObject({
    field: z.literal('customField'),
    reference: z.uuid().toLowerCase(),
    operator: z.enum(['has', 'lacks']),
    value: text,
  }),
  z.strictObject({
    field: z.literal('customField'),
    reference: z.uuid().toLowerCase(),
    operator: presence,
  }),
  z.strictObject({
    field: z.enum(['postOpened', 'postClicked']),
    operator: comparison,
    value: z.uuid().toLowerCase(),
  }),
  z.strictObject({
    field: z.literal('subscribedAt'),
    operator: z.enum(['on', 'before', 'after']),
    value: z.iso
      .date()
      .refine(
        (date) => !date.startsWith('0000-'),
        'Year must be at least 0001',
      ),
  }),
  z.strictObject({
    field: z.literal('subscribedAt'),
    operator: z.literal('withinDays'),
    value: days,
  }),
  z.strictObject({
    field: z.literal('lastOpened'),
    operator: z.enum(['withinDays', 'outsideDays']),
    value: days,
  }),
  z.strictObject({
    field: rates,
    operator: numeric,
    value: z.number().min(0).max(100),
    windowDays,
  }),
  z.strictObject({
    field: z.enum(['opens', 'clicks', 'delivered', 'bounces', 'complaints']),
    operator: numeric,
    value: z.int32().nonnegative(),
    windowDays,
  }),
  z.strictObject({
    field: z.literal('opensLastFive'),
    operator: numeric,
    value: z.int().min(0).max(5),
  }),
]);

const conditions = z.array(condition).max(20);
export const segmentRulesSchema = z
  .strictObject({
    match: z.enum(['all', 'any', 'none']),
    conditions,
    groups: z
      .array(
        z.strictObject({
          match: z.enum(['all', 'any']),
          conditions: conditions.min(1),
        }),
      )
      .max(10),
  })
  .refine(({ conditions, groups }) => {
    const count = groups.reduce(
      (sum, group) => sum + group.conditions.length,
      conditions.length,
    );
    return count > 0 && count <= 20;
  }, 'Use between 1 and 20 conditions across all groups');

const fields = z.strictObject({
  name: trimmed.min(1).max(120),
  description: trimmed.max(1000),
  type: z.enum(SegmentType),
  rules: segmentRulesSchema,
});

export const createSegmentSchema = fields
  .extend({
    description: fields.shape.description.default(''),
    type: fields.shape.type.default('DYNAMIC'),
    rules: segmentRulesSchema.optional(),
  })
  .refine(({ type, rules }) => (type === 'MANUAL' ? !rules : !!rules), {
    path: ['rules'],
    message:
      'Provide rules for dynamic or static segments and omit them for manual segments',
  });

export const updateSegmentSchema = fields
  .partial()
  .extend({
    version: z.int32().positive(),
  })
  .refine((input) => Object.keys(input).length > 1, 'Provide a change to save');

export const listSegmentsSchema = z.strictObject({
  q: trimmed.max(254).optional(),
});

const cursor = z.uuid().toLowerCase().optional();

export const segmentMembersSchema = listSegmentsSchema.extend({
  after: cursor,
});

export const previewQuerySchema = z.strictObject({
  after: cursor,
  limit: z.coerce.number().int().min(1).max(100).default(5),
  /** `readers` adds the member columns to the sample; `full` adds the matches' rates too. */
  detail: z.enum(['readers', 'full']).optional(),
});

const tagName = trimmed.min(1).max(80);

export const segmentBulkActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('tag'), tag: tagName }),
  z.strictObject({ action: z.literal('untag'), tag: tagName }),
  z.strictObject({
    action: z.literal('unsubscribe'),
    confirmed: z.literal(true),
  }),
  z.strictObject({
    action: z.literal('delete'),
    confirmed: z.literal(true),
  }),
]);

export type SegmentBulkActionInput = z.infer<typeof segmentBulkActionSchema>;

export type SegmentMembersQuery = z.infer<typeof segmentMembersSchema>;
export type PreviewQuery = z.infer<typeof previewQuerySchema>;
export type SegmentRules = z.infer<typeof segmentRulesSchema>;
export type Condition = z.infer<typeof condition>;
export type CreateSegmentInput = z.infer<typeof createSegmentSchema>;
export type UpdateSegmentInput = z.infer<typeof updateSegmentSchema>;

const unordered = (items: unknown[]) =>
  [...new Set(items.map((item) => JSON.stringify(item)))].sort();
const unorderedConditions = (items: Condition[]) =>
  unordered(
    items.map((item) =>
      Object.entries(item)
        .map(([key, value]) => [
          key,
          Array.isArray(value) ? unordered(value) : value,
        ])
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  );
const canonical = ({ match, conditions, groups }: SegmentRules) =>
  JSON.stringify([
    match,
    unorderedConditions(conditions),
    unordered(
      groups.map((group) => [
        group.match,
        unorderedConditions(group.conditions),
      ]),
    ),
  ]);

/**
 * Whether stored rules match the same subscribers. Only order and repeats are
 * ignored: treating a real change as equal would leave the membership wrong.
 */
export function sameRules(rules: SegmentRules, stored: unknown): boolean {
  // Stored rules may predate a normalization, such as lower-case references.
  const { data } = segmentRulesSchema.safeParse(stored);
  return !!data && canonical(rules) === canonical(data);
}
