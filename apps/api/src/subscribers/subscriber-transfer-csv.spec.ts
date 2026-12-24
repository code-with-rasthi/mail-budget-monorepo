import { describe, expect, it } from 'vitest';
import {
  canExportEmail,
  commitSchema,
  csvLine,
  exportSchema,
  importSchema,
  prepareRows,
  readCsv,
  safeOptionalCell,
  type ImportInput,
} from './subscriber-transfer-csv.js';

function input(csv: string, overrides: Partial<ImportInput> = {}): ImportInput {
  return {
    csv,
    format: 'generic',
    mode: 'audience',
    mapping: { email: 0 },
    ...overrides,
  };
}

describe('subscriber CSV transfers', () => {
  it('reads a BOM, quoted commas, and known beehiiv headers as text', () => {
    const csv =
      '\ufeffEmail Address,Status,Subscription Tier,Full Name\r\nreader@example.test,active,free,"Lee, Kai"\r\n';
    const { suggested } = readCsv(csv);
    expect(suggested).toEqual({ email: 0, status: 1, tier: 2, name: 3 });
    const result = prepareRows(
      input(csv, { format: 'beehiiv', mapping: { email: 0, ...suggested } }),
    );
    expect(result.candidates).toEqual([
      expect.objectContaining({ name: 'Lee, Kai' }),
    ]);
  });

  it('keeps suppressed, paid, unknown, and conflicting rows out of the audience', () => {
    const csv = [
      'email,status,tier,suppressed',
      'a@example.test,active,free,no',
      'A@example.test,unsubscribed,free,no',
      'b@example.test,active,free,permanent',
      'c@example.test,active,premium,no',
      'd@example.test,unrecognized,free,no',
      'e@example.test,active,free,no',
      'E@example.test,active,free,no',
    ].join('\n');
    const mapping = { email: 0, status: 1, tier: 2, suppression: 3 };
    const result = prepareRows(input(csv, { format: 'beehiiv', mapping }));
    expect(result.candidates.map(({ email }) => email)).toEqual([
      'e@example.test',
    ]);
    expect(result.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['conflict', 'excluded', 'review', 'duplicate']),
    );
    expect(() => prepareRows(input(csv))).toThrow('Use the detected status');
  });

  it('only applies explicit do-not-send rows from a file with a status column', () => {
    const csv =
      'email,status\none@example.test,active\ntwo@example.test,complained\nthree@example.test,paused';
    const rows = prepareRows(
      input(csv, { mode: 'suppression', mapping: { email: 0, status: 1 } }),
    );
    expect(rows.candidates).toEqual([
      { row: 2, email: 'two@example.test', status: 'COMPLAINED' },
    ]);
  });

  it('rejects oversized, malformed, and excessively long inputs', () => {
    expect(() => readCsv('a'.repeat(1024 * 1024 + 1))).toThrow('up to 1 MB');
    expect(() => readCsv('email\n"missing@example.test')).toThrow(
      'Check the CSV',
    );
    expect(() => readCsv('email\n' + 'x'.repeat(40_000))).toThrow(
      'Check the CSV',
    );
    expect(() =>
      readCsv('email\n' + 'reader@example.test\n'.repeat(10_001)),
    ).toThrow('up to 10,000');
  });

  it('preserves safe CSV values and leaves out formula-triggering cells', () => {
    expect(canExportEmail('reader+news@example.test')).toBe(true);
    expect(safeOptionalCell('＝2+2')).toBe('');
    expect(safeOptionalCell('  =2+2')).toBe('');
    expect(csvLine(['reader@example.test', 'Lee, "Kai"'])).toBe(
      '"reader@example.test","Lee, ""Kai"""\r\n',
    );
  });

  it('validates segment transfer combinations and normalizes segment IDs', () => {
    const upper = '0195A3B4-C5D6-7E8F-9012-3456789ABCDE';
    const lower = upper.toLowerCase();

    const parsedImport = importSchema.parse({
      csv: 'email\na@example.test',
      format: 'generic',
      mode: 'audience',
      segmentId: upper,
      mapping: { email: 0 },
    });
    expect(parsedImport.segmentId).toBe(lower);

    const parsedCommit = commitSchema.parse({
      csv: 'email\na@example.test',
      format: 'generic',
      mode: 'audience',
      segmentId: upper,
      mapping: { email: 0 },
      confirmed: true,
    });
    expect(parsedCommit.segmentId).toBe(lower);

    expect(
      importSchema.safeParse({
        csv: 'email\na@example.test',
        format: 'generic',
        mode: 'suppression',
        segmentId: lower,
        mapping: { email: 0 },
      }).success,
    ).toBe(false);
    expect(
      commitSchema.safeParse({
        csv: 'email\na@example.test',
        format: 'generic',
        mode: 'suppression',
        segmentId: lower,
        mapping: { email: 0 },
        confirmed: true,
      }).success,
    ).toBe(false);
    expect(
      commitSchema.safeParse({
        csv: 'email\na@example.test',
        format: 'generic',
        mode: 'audience',
        mapping: { email: 0 },
        confirmed: true,
        extra: true,
      }).success,
    ).toBe(false);

    const parsedExport = exportSchema.parse({
      format: 'generic',
      audience: 'records',
      segmentId: upper,
      segmentColumns: ['activity', 'identity'],
    });
    expect(parsedExport.segmentId).toBe(lower);

    expect(
      exportSchema.safeParse({
        format: 'generic',
        audience: 'records',
        segmentColumns: ['identity'],
      }).success,
    ).toBe(false);
    expect(
      exportSchema.safeParse({
        format: 'beehiiv',
        audience: 'eligible',
        segmentId: lower,
        segmentColumns: ['identity'],
      }).success,
    ).toBe(false);
    expect(
      exportSchema.safeParse({
        format: 'generic',
        audience: 'records',
        segmentId: lower,
        segmentColumns: [],
      }).success,
    ).toBe(false);
    expect(
      exportSchema.safeParse({
        format: 'beehiiv',
        audience: 'eligible',
        segmentId: upper,
      }).success,
    ).toBe(true);
  });

  it('keeps paid rows as existing-only candidates only for segment imports and flags paid/free conflicts', () => {
    const segmentId = '0195a3b4-c5d6-7e8f-9012-3456789abcde';
    const csv = [
      'email,status,tier,suppression',
      'paid@example.test,active,paid,no',
      'premium@example.test,active,premium,no',
      'blocked-paid@example.test,unsubscribed,paid,no',
      'suppressed-paid@example.test,active,paid,permanent',
      'paused-paid@example.test,paused,paid,no',
      'unknown-tier@example.test,active,enterprise,no',
      'dup-paid@example.test,active,paid,no',
      'DUP-PAID@example.test,active,paid,no',
      'conflict@example.test,active,free,no',
      'CONFLICT@example.test,active,paid,no',
    ].join('\n');
    const mapping = { email: 0, status: 1, tier: 2, suppression: 3 };

    const withoutSegment = prepareRows(input(csv, { mapping }));
    expect(withoutSegment.candidates).toEqual([]);
    expect([...withoutSegment.issues].sort((a, b) => a.row - b.row)).toEqual([
      { row: 1, code: 'excluded' },
      { row: 2, code: 'excluded' },
      { row: 3, code: 'excluded' },
      { row: 4, code: 'excluded' },
      { row: 5, code: 'excluded' },
      { row: 6, code: 'review' },
      { row: 7, code: 'conflict' },
      { row: 8, code: 'conflict' },
      { row: 9, code: 'conflict' },
      { row: 10, code: 'conflict' },
    ]);

    const withSegment = prepareRows(input(csv, { mapping, segmentId }));
    expect(withSegment.candidates).toEqual([
      {
        row: 1,
        email: 'paid@example.test',
        status: 'ACTIVE',
        name: undefined,
        originalSubscribedAt: undefined,
        originalSource: undefined,
        existingOnly: true,
      },
      {
        row: 2,
        email: 'premium@example.test',
        status: 'ACTIVE',
        name: undefined,
        originalSubscribedAt: undefined,
        originalSource: undefined,
        existingOnly: true,
      },
      {
        row: 7,
        email: 'dup-paid@example.test',
        status: 'ACTIVE',
        name: undefined,
        originalSubscribedAt: undefined,
        originalSource: undefined,
        existingOnly: true,
      },
    ]);
    expect(withSegment.issues).toEqual([
      { row: 3, code: 'excluded' },
      { row: 4, code: 'excluded' },
      { row: 5, code: 'excluded' },
      { row: 6, code: 'review' },
      { row: 8, code: 'duplicate' },
      { row: 9, code: 'conflict' },
      { row: 10, code: 'conflict' },
    ]);
  });
});
