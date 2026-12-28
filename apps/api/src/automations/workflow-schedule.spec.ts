import {
  computeAnniversaryDate,
  computeWaitDueAt,
  deriveWorkflowSchedule,
  resolveScheduleTimezone,
} from './workflow-schedule.js';
import { createWorkflowStarter } from './workflow-starters.js';

describe('workflow scheduling & derived offsets', () => {
  it('computes hours by exact elapsed time, even across a DST spring-forward boundary', () => {
    // 2026-03-08 01:30 EST = 06:30Z; 2 hours elapsed = 08:30Z (= 04:30 EDT).
    const from = new Date('2026-03-08T06:30:00.000Z');
    const res = computeWaitDueAt({
      from,
      wait: { amount: 2, unit: 'HOUR' },
      publicationTimezone: 'America/New_York',
    });
    expect(res.dueAt.toISOString()).toBe('2026-03-08T08:30:00.000Z');
    expect(res.timeZone).toBe('America/New_York');
    expect(res.timeZoneSource).toBe('publication');
    expect(res.adjustedForDstGap).toBe(false);
    expect(res.adjustedForWeekend).toBe(false);
  });

  it('computes calendar days and weeks preserving local wall clock across DST changes', () => {
    // 2026-03-07 09:00 EST = 14:00Z. +1 calendar day -> 2026-03-08 09:00 EDT = 13:00Z (23 elapsed hours).
    const beforeSpring = new Date('2026-03-07T14:00:00.000Z');
    const springRes = computeWaitDueAt({
      from: beforeSpring,
      wait: { amount: 1, unit: 'DAY' },
      publicationTimezone: 'America/New_York',
    });
    expect(springRes.dueAt.toISOString()).toBe('2026-03-08T13:00:00.000Z');

    // 2026-10-25 09:00 EDT = 13:00Z. +1 week -> 2026-11-01 09:00 EST = 14:00Z.
    const beforeFall = new Date('2026-10-25T13:00:00.000Z');
    const fallRes = computeWaitDueAt({
      from: beforeFall,
      wait: { amount: 1, unit: 'WEEK' },
      publicationTimezone: 'America/New_York',
    });
    expect(fallRes.dueAt.toISOString()).toBe('2026-11-01T14:00:00.000Z');
  });

  it('moves nonexistent DST gap local times forward to the first valid instant', () => {
    // 2026-03-08 02:30 does not exist in America/New_York (clocks jump 02:00 EST -> 03:00 EDT at 07:00Z).
    const res = computeWaitDueAt({
      from: new Date('2026-03-07T15:00:00.000Z'),
      wait: { amount: 1, unit: 'DAY', localTime: '02:30' },
      publicationTimezone: 'America/New_York',
    });
    expect(res.adjustedForDstGap).toBe(true);
    expect(res.dueAt.toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });

  it('picks the first valid occurrence for repeated DST fall-back local times', () => {
    // 2026-11-01 01:30 occurs twice in America/New_York: 05:30Z (EDT) and 06:30Z (EST).
    const res = computeWaitDueAt({
      from: new Date('2026-10-31T15:00:00.000Z'),
      wait: { amount: 1, unit: 'DAY', localTime: '01:30' },
      publicationTimezone: 'America/New_York',
    });
    expect(res.adjustedForDstGap).toBe(false);
    expect(res.dueAt.toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });

  it('shifts Saturday and Sunday targets to Monday at the same local clock time when skipWeekends is set', () => {
    // Friday 2026-06-05 14:00Z (10:00 EDT) + 1 day = Saturday -> Monday 2026-06-08 09:30 EDT (13:30Z).
    const saturday = computeWaitDueAt({
      from: new Date('2026-06-05T14:00:00.000Z'),
      wait: { amount: 1, unit: 'DAY', localTime: '09:30', skipWeekends: true },
      publicationTimezone: 'America/New_York',
    });
    expect(saturday.adjustedForWeekend).toBe(true);
    expect(saturday.dueAt.toISOString()).toBe('2026-06-08T13:30:00.000Z');

    // Friday + 2 days = Sunday -> Monday 2026-06-08 10:00 EDT (14:00Z).
    const sunday = computeWaitDueAt({
      from: new Date('2026-06-05T14:00:00.000Z'),
      wait: { amount: 2, unit: 'DAY', skipWeekends: true },
      publicationTimezone: 'America/New_York',
    });
    expect(sunday.adjustedForWeekend).toBe(true);
    expect(sunday.dueAt.toISOString()).toBe('2026-06-08T14:00:00.000Z');

    // Elapsed hours landing on Saturday shift to Monday at the same local wall clock.
    const hourWeekend = computeWaitDueAt({
      from: new Date('2026-06-05T22:00:00.000Z'), // Fri 18:00 EDT
      wait: { amount: 12, unit: 'HOUR', skipWeekends: true }, // Sat 06:00 EDT -> Mon 06:00 EDT (10:00Z)
      publicationTimezone: 'America/New_York',
    });
    expect(hourWeekend.adjustedForWeekend).toBe(true);
    expect(hourWeekend.dueAt.toISOString()).toBe('2026-06-08T10:00:00.000Z');

    // Elapsed hours landing on a weekday keep the exact elapsed instant even with skipWeekends.
    const hourWeekday = computeWaitDueAt({
      from: new Date('2026-06-03T14:00:00.000Z'), // Wed 10:00 EDT
      wait: { amount: 3, unit: 'HOUR', skipWeekends: true },
      publicationTimezone: 'America/New_York',
    });
    expect(hourWeekday.adjustedForWeekend).toBe(false);
    expect(hourWeekday.dueAt.toISOString()).toBe('2026-06-03T17:00:00.000Z');
  });

  it('resolves timezone with fallback reader -> publication -> UTC and reports which was used', () => {
    expect(
      resolveScheduleTimezone({
        useReaderTimezone: true,
        readerTimezone: 'Asia/Tokyo',
        publicationTimezone: 'America/New_York',
      }),
    ).toEqual({ timeZone: 'Asia/Tokyo', source: 'reader' });

    expect(
      resolveScheduleTimezone({
        useReaderTimezone: true,
        readerTimezone: null,
        publicationTimezone: 'America/New_York',
      }),
    ).toEqual({ timeZone: 'America/New_York', source: 'publication' });

    expect(
      resolveScheduleTimezone({
        useReaderTimezone: true,
        readerTimezone: 'Not/A_Zone',
        publicationTimezone: 'Also/Invalid',
      }),
    ).toEqual({ timeZone: 'UTC', source: 'utc' });
  });

  it('clamps Feb 29 signup anniversaries to Feb 28 in non-leap years and rejects invalid dates', () => {
    const leapSignup = new Date('2024-02-29T15:00:00.000Z');
    const nonLeap = computeAnniversaryDate({
      subscribedAt: leapSignup,
      after: new Date('2025-01-01T00:00:00.000Z'),
      publicationTimezone: 'UTC',
      localTime: '09:00',
    });
    expect(nonLeap.localDate).toBe('2025-02-28');
    expect(nonLeap.clampedFromLeapDay).toBe(true);
    expect(nonLeap.dueAt.toISOString()).toBe('2025-02-28T09:00:00.000Z');

    const nextLeap = computeAnniversaryDate({
      subscribedAt: leapSignup,
      after: new Date('2028-01-01T00:00:00.000Z'),
      publicationTimezone: 'UTC',
      localTime: '09:00',
    });
    expect(nextLeap.localDate).toBe('2028-02-29');
    expect(nextLeap.clampedFromLeapDay).toBe(false);

    expect(() =>
      computeWaitDueAt({
        from: new Date('not-a-date'),
        wait: { amount: 1, unit: 'DAY' },
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeAnniversaryDate({
        subscribedAt: new Date('invalid'),
        after: new Date('2026-01-01T00:00:00.000Z'),
      }),
    ).toThrow(RangeError);
  });

  it('derives days 0/2/5 for the welcome starter and days 0/5 after removing email 2', () => {
    const starter = createWorkflowStarter('welcome-new-readers', {
      name: 'Morning Paper',
    });
    const anchor = new Date('2026-06-01T13:00:00.000Z'); // Mon 09:00 EDT

    const initial = deriveWorkflowSchedule(starter.graph, {
      startAt: anchor,
      publicationTimezone: 'America/New_York',
    });
    expect(initial.emailCount).toBe(3);
    expect(
      initial.emails.map((e) => ({
        id: e.stepId,
        ordinal: e.ordinal,
        offsetDays: e.offsetDays,
      })),
    ).toEqual([
      { id: 'email_1', ordinal: 1, offsetDays: 0 },
      { id: 'email_2', ordinal: 2, offsetDays: 2 },
      { id: 'email_3', ordinal: 3, offsetDays: 5 },
    ]);

    // Remove email_2 while preserving wait_1 (2d) -> wait_2 (3d) -> email_3.
    const removed = structuredClone(starter.graph);
    removed.steps = removed.steps
      .filter((s) => s.id !== 'email_2')
      .map((s) => (s.id === 'wait_1' ? { ...s, next: 'wait_2' } : s));

    const afterRemoval = deriveWorkflowSchedule(removed, {
      startAt: anchor,
      publicationTimezone: 'America/New_York',
    });
    expect(afterRemoval.emailCount).toBe(2);
    expect(
      afterRemoval.emails.map((e) => ({
        id: e.stepId,
        ordinal: e.ordinal,
        offsetDays: e.offsetDays,
        waits: e.waits,
      })),
    ).toEqual([
      { id: 'email_1', ordinal: 1, offsetDays: 0, waits: [] },
      { id: 'email_3', ordinal: 2, offsetDays: 5, waits: ['wait_1', 'wait_2'] },
    ]);
    expect(afterRemoval.emails[1].scheduledAt?.toISOString()).toBe(
      '2026-06-06T13:00:00.000Z',
    );
  });

  it('evaluates sequential waits individually when skipWeekends prevents naive merging', () => {
    const starter = createWorkflowStarter('welcome-new-readers', {
      name: 'Morning Paper',
    });
    // Start Thu 2026-06-04 09:00 EDT:
    // wait_1 (+2d, skipWeekends) -> Sat Jun 6 -> Mon Jun 8 09:00 EDT
    // wait_2 (+3d) -> Thu Jun 11 09:00 EDT (NOT Tue Jun 9 as naive +5d would produce).
    const graph = structuredClone(starter.graph);
    graph.steps = graph.steps
      .filter((s) => s.id !== 'email_2')
      .map((s) =>
        s.id === 'wait_1' ? { ...s, skipWeekends: true, next: 'wait_2' } : s,
      );

    const schedule = deriveWorkflowSchedule(graph, {
      startAt: new Date('2026-06-04T13:00:00.000Z'),
      publicationTimezone: 'America/New_York',
    });
    expect(schedule.emails[1].hasCalendarRules).toBe(true);
    expect(schedule.emails[1].scheduledAt?.toISOString()).toBe(
      '2026-06-11T13:00:00.000Z',
    );
  });
});
