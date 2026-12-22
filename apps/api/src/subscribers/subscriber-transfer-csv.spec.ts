import { describe, expect, it } from 'vitest';
import {
  canExportEmail,
  csvLine,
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
});
