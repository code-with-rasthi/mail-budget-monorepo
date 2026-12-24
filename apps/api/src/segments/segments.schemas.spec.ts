import {
  createSegmentSchema,
  previewQuerySchema,
  sameRules,
  segmentBulkActionSchema,
  segmentMembersSchema,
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

  it('treats only reordered or repeated rules as the same', () => {
    const named = { field: 'name', operator: 'present' };
    const from = (...value: string[]) => ({
      field: 'country',
      operator: 'oneOf',
      value,
    });
    const build = (...conditions: object[]) =>
      segmentRulesSchema.parse({
        match: 'all',
        conditions,
        groups: [
          { match: 'any', conditions: [paid, from('US', 'CA')] },
          { match: 'all', conditions: [named] },
        ],
      });
    const base = build(paid, named, from('US', 'CA'));
    expect(sameRules(base, structuredClone(base))).toBe(true);
    expect(sameRules(build(from('CA', 'US', 'CA'), named, paid), base)).toBe(
      true,
    );
    expect(sameRules(build(paid, paid, named, from('US', 'CA')), base)).toBe(
      true,
    );
    const [first, second] = base.groups;
    const reordered = {
      ...base,
      groups: [
        second,
        { ...first, conditions: [...first.conditions].reverse() },
      ],
    };
    expect(sameRules(reordered, base)).toBe(true);
    for (const different of [
      { ...base, match: 'any' as const },
      { ...base, match: 'none' as const },
      { ...base, groups: [first] },
      { ...base, groups: [{ ...first, match: 'all' as const }, second] },
      // The same conditions in the other group.
      {
        ...base,
        groups: [
          { ...first, conditions: second.conditions },
          { ...second, conditions: first.conditions },
        ],
      },
      build(paid, named),
      build(paid, named, from('US')),
      build({ ...paid, operator: 'isNot' }, named, from('US', 'CA')),
      build({ ...paid, value: 'FREE' }, named, from('US', 'CA')),
    ])
      expect(sameRules(different, base)).toBe(false);
    expect(sameRules(base, { unreadable: true })).toBe(false);
  });
});

describe('Segment member queries', () => {
  const after = '123E4567-E89B-42D3-A456-426614174000';
  it('trims the search and normalizes the cursor', () => {
    expect(segmentMembersSchema.parse({})).toEqual({});
    expect(segmentMembersSchema.parse({ q: '  ', after })).toEqual({
      q: '',
      after: after.toLowerCase(),
    });
    const q = 'x'.repeat(254);
    expect(segmentMembersSchema.parse({ q: ` ${q} ` })).toEqual({ q });
  });
  it.each([
    { q: 'x'.repeat(255) },
    { q: 'a\0b' },
    { q: ['a', 'b'] },
    { after: '' },
    { after: 'invalid' },
    { limit: '10' },
  ])('rejects %j', (query) => {
    expect(segmentMembersSchema.safeParse(query).success).toBe(false);
  });
});

describe('Segment bulk actions', () => {
  it('accepts valid payloads and trims tag names', () => {
    expect(
      segmentBulkActionSchema.parse({ action: 'tag', tag: '  VIP  ' }),
    ).toEqual({ action: 'tag', tag: 'VIP' });
    expect(
      segmentBulkActionSchema.parse({ action: 'untag', tag: 'a'.repeat(80) }),
    ).toEqual({ action: 'untag', tag: 'a'.repeat(80) });
    expect(
      segmentBulkActionSchema.parse({ action: 'unsubscribe', confirmed: true }),
    ).toEqual({ action: 'unsubscribe', confirmed: true });
    expect(
      segmentBulkActionSchema.parse({ action: 'delete', confirmed: true }),
    ).toEqual({ action: 'delete', confirmed: true });
  });

  it.each([
    {},
    { action: 'export' },
    { action: 'tag' },
    { action: 'tag', tag: '' },
    { action: 'tag', tag: '   ' },
    { action: 'tag', tag: 'a'.repeat(81) },
    { action: 'tag', tag: 'a\0b' },
    { action: 'tag', tag: 'vip', confirmed: true },
    { action: 'tag', tag: 'vip', extra: 1 },
    { action: 'untag' },
    { action: 'untag', tag: '   ' },
    { action: 'untag', tag: 'vip', extra: true },
    { action: 'unsubscribe' },
    { action: 'unsubscribe', confirmed: false },
    { action: 'unsubscribe', confirmed: 'true' },
    { action: 'unsubscribe', confirmed: true, tag: 'vip' },
    { action: 'unsubscribe', confirmed: true, extra: 1 },
    { action: 'delete' },
    { action: 'delete', confirmed: false },
    { action: 'delete', tag: 'vip' },
    { action: 'delete', confirmed: true, tag: 'vip' },
    { action: 'delete', confirmed: true, extra: 1 },
  ])('rejects %j', (body) => {
    expect(segmentBulkActionSchema.safeParse(body).success).toBe(false);
  });
});
