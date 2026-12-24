import {
  countryCode,
  matchingSubscribersQuery,
  previewQuery,
} from './segment-query.js';
import type { SegmentRules } from './segments.schemas.js';

const asOf = new Date('2026-12-23T12:00:00Z');
const publicationId = '123e4567-e89b-42d3-a456-426614174000';
const paid: SegmentRules = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
  groups: [],
};

describe('Segment matching SQL', () => {
  it.each([
    ['United Kingdom', 'GB'],
    ['UK', 'GB'],
    ['gb', 'GB'],
    ['France', 'FR'],
    ['Russia', 'RU'],
    ['Serbia', 'RS'],
    ['Benin', 'BJ'],
    ['Burkina Faso', 'BF'],
    ['Timor-Leste', 'TL'],
    ['Congo - Kinshasa', 'CD'],
    ['United States', 'US'],
    ['USA', 'US'],
    ['Turkey', 'TR'],
  ])('normalizes %s to %s', (name, code) =>
    expect(countryCode(name)).toBe(code),
  );

  it('uses indexed predicates and returns IDs alone for a profile refresh', () => {
    const query = matchingSubscribersQuery(
      publicationId,
      {
        ...paid,
        groups: [
          {
            match: 'any',
            conditions: [
              { field: 'country', operator: 'is', value: 'France' },
              { field: 'subscribedAt', operator: 'on', value: '2024-02-29' },
            ],
          },
        ],
      },
      asOf,
    );
    expect(query.text).toContain('SELECT s.id FROM subscribers');
    expect(query.text).not.toMatch(
      /email_|GROUP BY|lower\(|statement_timestamp|s\.subscribed_at::/i,
    );
    expect(query.values).toEqual([
      publicationId,
      'PAID',
      'FR',
      new Date('2024-02-29T00:00:00Z'),
      new Date('2024-03-01T00:00:00Z'),
    ]);
  });
  it('restricts sample click aggregation to the page and leaves profiles inline', () => {
    const query = previewQuery(
      publicationId,
      paid,
      { limit: 5, after: publicationId },
      asOf,
    );
    expect(query.text).toContain('matching AS NOT MATERIALIZED');
    expect(query.text).toContain('d.subscriber_id=p.id');
    expect(query.text).not.toContain('row_number()');
  });
  it('derives matches and coverage from a single delivery summary scan', () => {
    const query = previewQuery(
      publicationId,
      {
        match: 'all',
        conditions: [
          { field: 'clicks', operator: 'gte', value: 3, windowDays: 30 },
          { field: 'lastOpened', operator: 'outsideDays', value: 7 },
        ],
        groups: [],
      },
      { limit: 5 },
      asOf,
    );
    expect(query.text).not.toMatch(/email_events|CROSS JOIN LATERAL/i);
    expect(query.text.match(/GROUP BY a.subscriber_id/g)).toHaveLength(1);
    expect(query.text).toContain('stats.metric_0 IS NOT NULL');
    expect(query.text).toContain('stats.metric_1 IS NOT NULL');
  });
  it('rejects empty groups even for invalid persisted definitions', () => {
    for (const rules of [
      { ...paid, conditions: [] },
      { ...paid, groups: [{ match: 'any' as const, conditions: [] }] },
    ]) {
      expect(() =>
        matchingSubscribersQuery(publicationId, rules, asOf),
      ).toThrow(/empty/);
    }
  });
  it('uses bound parameters for literal substring searches', () => {
    const value = "50%_ O'Neil";
    const q = matchingSubscribersQuery(
      publicationId,
      { ...paid, conditions: [{ field: 'name', operator: 'contains', value }] },
      asOf,
    );
    expect(q.text).not.toContain(value);
    expect(q.values).toContain(value);
  });
});
