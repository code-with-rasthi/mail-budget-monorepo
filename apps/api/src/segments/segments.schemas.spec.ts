import {
  createSegmentSchema,
  previewQuerySchema,
  segmentRulesSchema,
  updateSegmentSchema,
} from './segments.schemas.js';

const paid = { field: 'tier', operator: 'is', value: 'PAID' };
const group = { match: 'any', conditions: [paid] };
const rules = { match: 'none', conditions: [], groups: [group] };
const manual = { name: 'Imported', type: 'MANUAL' };

describe('Segment inputs', () => {
  it('defaults to five preview rows and accepts bounded cursor pages', () => {
    expect(previewQuerySchema.parse({})).toEqual({ limit: 5 });
    const after = '123e4567-e89b-42d3-a456-426614174000';
    expect(previewQuerySchema.parse({ after, limit: '20' })).toEqual({
      after,
      limit: 20,
    });
    for (const limit of ['0', '2.5', '101']) {
      expect(previewQuerySchema.safeParse({ limit }).success).toBe(false);
    }
  });

  it('allows group-only definitions, optional descriptions and partial edits', () => {
    expect(
      createSegmentSchema.parse({ name: ' Paid ', type: 'STATIC', rules }),
    ).toEqual({
      name: 'Paid',
      description: '',
      type: 'STATIC',
      rules,
    });
    expect(
      updateSegmentSchema.parse({ version: 2, description: '  ' }),
    ).toEqual({ version: 2, description: '' });
  });

  it('requires a name and protects server-owned fields', () => {
    for (const changes of [
      { name: ' ' },
      { name: 'a'.repeat(121) },
      { name: 'a\0b' },
      { description: 'a'.repeat(1001) },
      { version: 1 },
      { systemKey: 'paid' },
      { publicationId: 'other' },
    ]) {
      expect(
        createSegmentSchema.safeParse({ ...manual, ...changes }).success,
      ).toBe(false);
    }
    expect(updateSegmentSchema.safeParse({ version: 1 }).success).toBe(false);
  });

  it('requires rules only on rule-based segments', () => {
    for (const input of [
      { name: 'New' },
      { name: 'New', type: 'STATIC' },
      { ...manual, rules },
    ]) {
      expect(createSegmentSchema.safeParse(input).success).toBe(false);
    }
    expect(createSegmentSchema.safeParse(manual).success).toBe(true);
  });

  it('limits the entire tree to 20 conditions and 10 nonempty groups', () => {
    const groups = Array(10).fill(group);
    expect(
      segmentRulesSchema.safeParse({
        ...rules,
        groups,
        conditions: Array(10).fill(paid),
      }).success,
    ).toBe(true);
    for (const invalid of [
      { groups: [] },
      { groups: [{ ...group, conditions: [] }] },
      { groups: [...groups, group] },
      { groups, conditions: Array(11).fill(paid) },
    ]) {
      expect(
        segmentRulesSchema.safeParse({ ...rules, ...invalid }).success,
      ).toBe(false);
    }
  });

  it('checks field, operator and value combinations before storage', () => {
    for (const condition of [
      { ...paid, value: 'UNKNOWN' },
      { ...paid, operator: 'contains' },
      { field: 'country', operator: 'oneOf', value: [] },
      { field: 'customField', operator: 'has', value: 'option' },
      { field: 'clicks', operator: 'gt', value: 3, windowDays: 0 },
      { field: 'openRate', operator: 'gt', value: 101 },
      { field: 'subscribedAt', operator: 'before', value: '2025-02-30' },
      { field: 'subscribedAt', operator: 'on', value: '0000-01-01' },
    ]) {
      expect(
        segmentRulesSchema.safeParse({ ...rules, conditions: [condition] })
          .success,
      ).toBe(false);
    }
  });
});
