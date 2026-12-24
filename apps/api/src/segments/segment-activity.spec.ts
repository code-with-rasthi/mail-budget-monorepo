import { activityScope, metric } from './segment-activity.js';
import type { Condition, SegmentRules } from './segments.schemas.js';

const now = new Date('2026-12-23T00:00:00Z');
const postId = '123e4567-e89b-42d3-a456-426614174000';
const post: Condition = { field: 'postOpened', operator: 'is', value: postId };
const clicks: Condition = {
  field: 'clicks',
  operator: 'gte',
  value: 1,
  windowDays: 7,
};
const all = (...conditions: Condition[]): SegmentRules => ({
  match: 'all',
  conditions,
  groups: [],
});

describe('Segment activity scope', () => {
  it('restricts a single post without restricting unrelated windowed metrics', () => {
    expect(activityScope(all(post), now)?.filter.values).toEqual([postId]);
    const mixed = activityScope(
      {
        ...all(post),
        groups: [
          {
            match: 'any',
            conditions: [
              clicks,
              { field: 'delivered', operator: 'gt', value: 1, windowDays: 30 },
            ],
          },
        ],
      },
      now,
    )!;
    expect(mixed.filter.text).toMatch(/d.sent_at > .* OR m.post_id IN/);
    expect(mixed.filter.values).toEqual([
      new Date('2026-11-23T00:00:00Z'),
      postId,
    ]);
    expect(mixed.conditions).toHaveLength(3);
  });
  it('does not prune older sends for any unbounded condition', () => {
    expect(
      activityScope(
        all(clicks, {
          field: 'lastOpened',
          operator: 'outsideDays',
          value: 60,
        }),
        now,
      )?.filter.text,
    ).toBe('');
    expect(
      activityScope(
        all({ field: 'status', operator: 'is', value: 'ACTIVE' }),
        now,
      ),
    ).toBeNull();
  });
  it('ranks only tracked, reached emails and requires five observations', () => {
    const scope = activityScope(
      all({ field: 'opensLastFive', operator: 'gte', value: 4 }),
      now,
    );
    const expr = metric(scope!.conditions[0], now);
    expect(expr.text).toContain('a.reached AND a.open_known');
    expect(expr.text).toContain('>= 5');
  });
});
