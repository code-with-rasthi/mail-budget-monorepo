import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { signUpSchema } from '../auth/auth.schemas.js';
import { apiError } from '../common/errors.js';

export const MAX_CSV_BYTES = 1024 * 1024;
export const MAX_IMPORT_ROWS = 10_000;
const MAX_COLUMNS = 80;
const column = z
  .number()
  .int()
  .min(0)
  .max(MAX_COLUMNS - 1);
const csv = z.string().min(1).max(MAX_CSV_BYTES);

export const formats = z.enum(['generic', 'beehiiv']);
export const segmentColumnGroups = z.enum([
  'identity',
  'subscription',
  'activity',
]);
const segmentId = z.uuid().toLowerCase().optional();
export const inspectSchema = z.strictObject({ csv, format: formats });
export const importSchema = inspectSchema
  .extend({
    mode: z.enum(['audience', 'suppression']),
    segmentId,
    mapping: z.strictObject({
      email: column,
      name: column.optional(),
      status: column.optional(),
      tier: column.optional(),
      subscribedAt: column.optional(),
      source: column.optional(),
      suppression: column.optional(),
    }),
  })
  .refine(({ mode, segmentId }) => !segmentId || mode === 'audience', {
    message: 'Segment imports support audience imports only.',
  });
export const commitSchema = importSchema.safeExtend({
  confirmed: z.literal(true),
});
export const exportSchema = z
  .strictObject({
    format: formats,
    audience: z.enum(['eligible', 'records']),
    tier: z.enum(['FREE', 'PAID']).optional(),
    q: z.string().trim().max(254).optional(),
    ids: z.array(z.uuid()).min(1).max(100).optional(),
    cursor: z
      .strictObject({ after: z.uuid(), asOf: z.iso.datetime() })
      .optional(),
    segmentId,
    segmentColumns: z.array(segmentColumnGroups).min(1).max(3).optional(),
  })
  .refine(
    ({ format, audience }) => format !== 'beehiiv' || audience === 'eligible',
    {
      message: 'The beehiiv export contains eligible free subscribers only.',
    },
  )
  .refine(({ segmentId, segmentColumns }) => !segmentColumns || !!segmentId, {
    message: 'Segment columns require a segment.',
  })
  .refine(
    ({ format, segmentColumns }) => !segmentColumns || format !== 'beehiiv',
    {
      message: 'The beehiiv export uses a fixed set of columns.',
    },
  );

export type ImportInput = z.infer<typeof importSchema>;
export type Mapping = ImportInput['mapping'];
export type ExportInput = z.infer<typeof exportSchema>;
export type SegmentColumnGroup = z.infer<typeof segmentColumnGroups>;
export type Suppression =
  'UNSUBSCRIBED' | 'BOUNCED' | 'COMPLAINED' | 'SUPPRESSED';

export interface Candidate {
  row: number;
  email: string;
  name?: string;
  originalSubscribedAt?: string;
  originalSource?: string;
  status: 'ACTIVE' | Suppression;
  existingOnly?: boolean;
}

export type IssueCode =
  | 'invalid'
  | 'duplicate'
  | 'conflict'
  | 'excluded'
  | 'review'
  | 'existing'
  | 'blocked'
  | 'changed'
  | 'limit'; // the owner's Publinn plan has no room for it
export interface RowIssue {
  row: number;
  code: IssueCode;
  /** Set on a blocked row whose current subscriber opted out. */
  reason?: 'unsubscribed';
}

const aliases = {
  email: ['email', 'emailaddress', 'recipientemail'],
  name: ['name', 'fullname', 'subscribername'],
  status: ['status', 'subscriptionstatus', 'subscriberstatus'],
  tier: ['plan', 'tier', 'subscriptiontier'],
  subscribedAt: [
    'originalsignupdate',
    'originalsubscribedat',
    'subscribedat',
    'subscribedon',
    'createdat',
    'created',
    'joined',
    'signupdate',
  ],
  source: ['originalsource', 'source', 'utmsource', 'acquisitionsource'],
  suppression: ['suppressed', 'suppression', 'issuppressed'],
} satisfies Record<keyof Mapping, string[]>;

function headerKey(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, '');
}

export function readCsv(text: string) {
  if (Buffer.byteLength(text) > MAX_CSV_BYTES)
    throw apiError(413, 'csv_too_large', 'Choose a CSV file up to 1 MB.');
  if (text.includes('\0') || text.includes('\ufffd'))
    throw apiError(
      422,
      'invalid_csv',
      'Save the file as a UTF-8 CSV and try again.',
    );

  let count = 0;
  let records: string[][];
  try {
    records = parse(text, {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 32_768,
      on_record(record: string[]) {
        if (++count > MAX_IMPORT_ROWS + 1 || record.length > MAX_COLUMNS)
          throw new RangeError();
        return record;
      },
    });
  } catch (error) {
    if (error instanceof RangeError && count > MAX_IMPORT_ROWS + 1)
      throw apiError(
        413,
        'too_many_csv_rows',
        'Use a CSV with up to 10,000 data rows.',
      );
    throw apiError(
      422,
      'invalid_csv',
      'Check the CSV quoting, column count, and encoding.',
    );
  }

  const [columns, ...rows] = records;
  if (!columns || !rows.length || columns.some((value) => value.length > 160))
    throw apiError(
      422,
      'invalid_csv',
      'Include a header and at least one data row, with short column names.',
    );
  const keys = columns.map(headerKey);
  const suggested = Object.fromEntries(
    Object.entries(aliases).flatMap(([field, names]) => {
      const matching = keys.flatMap((key, idx) =>
        names.includes(key) ? [idx] : [],
      );
      return matching.length === 1 ? [[field, matching[0]]] : [];
    }),
  ) as Partial<Mapping>;
  return { columns, rows, suggested };
}

const suppressedStates = new Map<string, Suppression>([
  ['unsubscribed', 'UNSUBSCRIBED'],
  ['bounced', 'BOUNCED'],
  ['hard bounce', 'BOUNCED'],
  ['complained', 'COMPLAINED'],
  ['spam complaint', 'COMPLAINED'],
  ['inactive', 'SUPPRESSED'],
  ['suppressed', 'SUPPRESSED'],
]);
const pausedStates = new Set([
  'pending',
  'paused',
  'needs approval',
  'awaiting approval',
  'validating',
]);
const suppressedValues = new Set([
  'yes',
  'true',
  '1',
  'suppressed',
  'temporary',
  'permanent',
]);
const clearValues = new Set(['', 'false', 'no', '0', 'none', 'unsuppressed']);

function dateFromCsv(value: string) {
  if (!value) return undefined;
  // Full beehiiv exports can include a date or a UTC timestamp with a space.
  const date = value
    .replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T')
    .replace(/ UTC$/, 'Z');
  if (z.iso.date().safeParse(date).success) return new Date(date).toISOString();
  const parsed = z.iso.datetime({ offset: true }).safeParse(date);
  if (parsed.success) return new Date(parsed.data).toISOString();
}

export function prepareRows(input: ImportInput) {
  const { columns, rows, suggested } = readCsv(input.csv);
  const { mapping, mode } = input;
  const mapped = Object.values(mapping);
  if (
    new Set(mapped).size !== mapped.length ||
    mapped.some((idx) => idx >= columns.length)
  )
    throw apiError(
      422,
      'invalid_mapping',
      'Map each field to a different column in the file.',
    );
  // A recognizable safety column cannot be ignored or remapped to a cosmetic field.
  for (const field of ['status', 'tier', 'suppression'] as const) {
    const matching = columns.filter((name) =>
      aliases[field].includes(headerKey(name)),
    ).length;
    if (
      matching > 1 ||
      (suggested[field] !== undefined && suggested[field] !== mapping[field])
    )
      throw apiError(
        422,
        'invalid_mapping',
        'Use the detected status, tier, and suppression columns. Remove ambiguous duplicates.',
      );
  }
  if (
    input.format === 'beehiiv' &&
    mode === 'audience' &&
    (mapping.status === undefined || mapping.tier === undefined)
  )
    throw apiError(
      422,
      'beehiiv_columns_required',
      'Use a beehiiv export that includes both status and tier.',
    );

  const issues = new Map<number, IssueCode>();
  const byEmail = new Map<string, { row: number; candidate?: Candidate }[]>();
  for (const [index, cells] of rows.entries()) {
    const row = index + 1; // Data row number, excluding the header and blank records.
    const read = (field: keyof Mapping) =>
      cells[mapping[field] ?? -1]?.trim() ?? '';
    const email = signUpSchema.shape.email.safeParse(read('email'));
    if (!email.success) {
      issues.set(row, 'invalid');
      continue;
    }
    const status = read('status').toLowerCase().replace(/_/g, ' ');
    const suppression = read('suppression').toLowerCase();
    const tier = read('tier').toLowerCase();
    const paid = ['paid', 'premium'].includes(tier);
    const existingOnly = Boolean(input.segmentId) && paid;
    const blocked =
      suppressedStates.get(status) ??
      (suppressedValues.has(suppression) ? 'SUPPRESSED' : undefined);
    const originalSubscribedAt = dateFromCsv(read('subscribedAt'));
    let decision: IssueCode | undefined;
    let candidate: Candidate | undefined;
    if (cells.length !== columns.length) decision = 'invalid';
    else if (mode === 'suppression') {
      if (
        blocked ||
        (!status &&
          mapping.status === undefined &&
          mapping.suppression === undefined)
      ) {
        candidate = { row, email: email.data, status: blocked ?? 'SUPPRESSED' };
      } else {
        decision = 'excluded';
      }
    } else if (
      blocked ||
      pausedStates.has(status) ||
      (paid && !input.segmentId)
    ) {
      decision = 'excluded';
    } else if (
      !clearValues.has(suppression) ||
      (mapping.status !== undefined && status !== 'active') ||
      (mapping.tier !== undefined && tier !== 'free' && !existingOnly) ||
      (read('subscribedAt') && !originalSubscribedAt)
    ) {
      decision = 'review';
    } else {
      const name = read('name');
      const originalSource = read('source');
      if (
        name.length > 100 ||
        originalSource.length > 254 ||
        Array.from(name + originalSource).some((character) => {
          const code = character.charCodeAt(0);
          return code < 32 || code === 127;
        })
      ) {
        decision = 'invalid';
      } else {
        candidate = {
          row,
          email: email.data,
          status: 'ACTIVE',
          name: name || undefined,
          originalSubscribedAt,
          originalSource: originalSource || undefined,
          ...(existingOnly ? { existingOnly: true } : {}),
        };
      }
    }
    if (decision) issues.set(row, decision);
    const group = byEmail.get(email.data) ?? [];
    group.push({ row, candidate });
    byEmail.set(email.data, group);
  }

  const candidates: Candidate[] = [];
  for (const group of byEmail.values()) {
    const [first, ...rest] = group;
    if (!first) continue;
    const candidate = first.candidate;
    if (
      candidate &&
      rest.every(
        ({ candidate: other }) =>
          other &&
          other.status === candidate.status &&
          other.name === candidate.name &&
          other.originalSubscribedAt === candidate.originalSubscribedAt &&
          other.originalSource === candidate.originalSource &&
          other.existingOnly === candidate.existingOnly,
      )
    ) {
      candidates.push(candidate);
      for (const item of rest) issues.set(item.row, 'duplicate');
    } else if (group.length > 1) {
      for (const item of group) issues.set(item.row, 'conflict');
    }
  }
  return {
    total: rows.length,
    candidates,
    issues: [...issues].map(([row, code]) => ({ row, code })),
  };
}

// CSV fields can be interpreted as spreadsheet formulas even when quoted.
const unsafeCell = /^[\t\r\n]|^\s*[=+@\-＝＋＠－]/u;
const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
export const csvLine = (cells: string[]) => cells.map(quote).join(',') + '\r\n';
export const canExportEmail = (email: string) =>
  !unsafeCell.test(email) && signUpSchema.shape.email.safeParse(email).success;
export const safeOptionalCell = (value: string | null | undefined) =>
  value && !unsafeCell.test(value) ? value : '';
