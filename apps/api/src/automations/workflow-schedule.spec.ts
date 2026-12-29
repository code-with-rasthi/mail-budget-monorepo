import {
  computeAnniversaryDate,
  computeWaitDueAt,
  deriveWorkflowSchedule,
  resolveScheduleTimezone,
  testSchedule,
} from './workflow-schedule.js';
import { createWorkflowStarter } from './workflow-starters.js';
import type { WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

const REV_1 = '01900000-0000-7000-8000-000000000001';
const REV_2 = '01900000-0000-7000-8000-000000000002';

describe('workflow scheduling & derived offsets', () => {
  it('computes hours by exact elapsed time, even across a DST spring-forward boundary', () => {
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

  it('keeps HOUR + localTime >= elapsed target across both occurrences of a DST fall-back repeat', () => {
    // 2026-11-01 01:30 occurs twice in America/New_York: 05:30Z (EDT) and 06:30Z (EST).
    // Starting at 04:30Z (00:30 EDT) + 1h -> 05:30Z hits the FIRST 01:30 occurrence.
    const firstOcc = computeWaitDueAt({
      from: new Date('2026-11-01T04:30:00.000Z'),
      wait: { amount: 1, unit: 'HOUR', localTime: '01:30' },
      publicationTimezone: 'America/New_York',
    });
    expect(firstOcc.dueAt.toISOString()).toBe('2026-11-01T05:30:00.000Z');

    // Starting at 05:30Z (first 01:30 EDT) + 1h -> 06:30Z MUST hit the SECOND 01:30 occurrence (EST), never 05:30Z.
    const secondOcc = computeWaitDueAt({
      from: new Date('2026-11-01T05:30:00.000Z'),
      wait: { amount: 1, unit: 'HOUR', localTime: '01:30' },
      publicationTimezone: 'America/New_York',
    });
    expect(secondOcc.dueAt.toISOString()).toBe('2026-11-01T06:30:00.000Z');

    // Starting at 05:31Z + 1h -> 06:31Z is past both 01:30 occurrences -> next day 01:30 EST (06:30Z).
    const nextDay = computeWaitDueAt({
      from: new Date('2026-11-01T05:31:00.000Z'),
      wait: { amount: 1, unit: 'HOUR', localTime: '01:30' },
      publicationTimezone: 'America/New_York',
    });
    expect(nextDay.dueAt.toISOString()).toBe('2026-11-02T06:30:00.000Z');
  });

  it('computes calendar days and weeks preserving local wall clock across DST changes', () => {
    const springRes = computeWaitDueAt({
      from: new Date('2026-03-07T14:00:00.000Z'),
      wait: { amount: 1, unit: 'DAY' },
      publicationTimezone: 'America/New_York',
    });
    expect(springRes.dueAt.toISOString()).toBe('2026-03-08T13:00:00.000Z');

    const fallRes = computeWaitDueAt({
      from: new Date('2026-10-25T13:00:00.000Z'),
      wait: { amount: 1, unit: 'WEEK' },
      publicationTimezone: 'America/New_York',
    });
    expect(fallRes.dueAt.toISOString()).toBe('2026-11-01T14:00:00.000Z');
  });

  it('moves nonexistent DST gap local times forward to the first valid instant', () => {
    const res = computeWaitDueAt({
      from: new Date('2026-03-07T15:00:00.000Z'),
      wait: { amount: 1, unit: 'DAY', localTime: '02:30' },
      publicationTimezone: 'America/New_York',
    });
    expect(res.adjustedForDstGap).toBe(true);
    expect(res.dueAt.toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });

  it('picks the first valid occurrence for repeated DST fall-back local times on calendar waits', () => {
    const res = computeWaitDueAt({
      from: new Date('2026-10-31T15:00:00.000Z'),
      wait: { amount: 1, unit: 'DAY', localTime: '01:30' },
      publicationTimezone: 'America/New_York',
    });
    expect(res.adjustedForDstGap).toBe(false);
    expect(res.dueAt.toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });

  it('shifts Saturday and Sunday targets to Monday at the same local clock time when skipWeekends is set', () => {
    const saturday = computeWaitDueAt({
      from: new Date('2026-06-05T14:00:00.000Z'),
      wait: { amount: 1, unit: 'DAY', localTime: '09:30', skipWeekends: true },
      publicationTimezone: 'America/New_York',
    });
    expect(saturday.adjustedForWeekend).toBe(true);
    expect(saturday.dueAt.toISOString()).toBe('2026-06-08T13:30:00.000Z');

    const sunday = computeWaitDueAt({
      from: new Date('2026-06-05T14:00:00.000Z'),
      wait: { amount: 2, unit: 'DAY', skipWeekends: true },
      publicationTimezone: 'America/New_York',
    });
    expect(sunday.adjustedForWeekend).toBe(true);
    expect(sunday.dueAt.toISOString()).toBe('2026-06-08T14:00:00.000Z');

    const hourWeekend = computeWaitDueAt({
      from: new Date('2026-06-05T22:00:00.000Z'),
      wait: { amount: 12, unit: 'HOUR', skipWeekends: true },
      publicationTimezone: 'America/New_York',
    });
    expect(hourWeekend.adjustedForWeekend).toBe(true);
    expect(hourWeekend.dueAt.toISOString()).toBe('2026-06-08T10:00:00.000Z');

    const hourWeekday = computeWaitDueAt({
      from: new Date('2026-06-03T14:00:00.000Z'),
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

  it('computes first signup anniversary only (clamping Feb 29 to Feb 28) and returns null once passed', () => {
    const leapSignup = new Date('2024-02-29T15:00:00.000Z');
    const first = computeAnniversaryDate({
      subscribedAt: leapSignup,
      after: new Date('2025-01-01T00:00:00.000Z'),
      publicationTimezone: 'UTC',
      localTime: '09:00',
    });
    expect(first).toMatchObject({
      localDate: '2025-02-28',
      clampedFromLeapDay: true,
    });
    expect(first?.dueAt.toISOString()).toBe('2025-02-28T09:00:00.000Z');

    // Once the first anniversary has passed, there is no later-year occurrence.
    expect(
      computeAnniversaryDate({
        subscribedAt: leapSignup,
        after: new Date('2025-02-28T09:00:01.000Z'),
        publicationTimezone: 'UTC',
        localTime: '09:00',
      }),
    ).toBeNull();
    expect(
      computeAnniversaryDate({
        subscribedAt: leapSignup,
        after: new Date('2028-01-01T00:00:00.000Z'),
        publicationTimezone: 'UTC',
        localTime: '09:00',
      }),
    ).toBeNull();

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
    const anchor = new Date('2026-06-01T13:00:00.000Z');

    const initial = deriveWorkflowSchedule(starter.graph, {
      startAt: anchor,
      publicationTimezone: 'America/New_York',
    });
    expect(initial.offsetMode).toBe('resolved');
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

  it('returns nominal offsets without anchor and resolved local-date offsets with anchor when skipWeekends shifts dates', () => {
    const starter = createWorkflowStarter('welcome-new-readers', {
      name: 'Morning Paper',
    });
    const graph = structuredClone(starter.graph);
    graph.steps = graph.steps
      .filter((s) => s.id !== 'email_2')
      .map((s) =>
        s.id === 'wait_1' ? { ...s, skipWeekends: true, next: 'wait_2' } : s,
      );

    // Without anchor: explicit nominal mode reports 5 days (2 + 3) and null scheduledAt.
    const nominal = deriveWorkflowSchedule(graph, {
      publicationTimezone: 'America/New_York',
    });
    expect(nominal.offsetMode).toBe('nominal');
    expect(nominal.emails[1]).toMatchObject({
      offsetMode: 'nominal',
      offsetDays: 5,
      scheduledAt: null,
      hasCalendarRules: true,
    });

    // With Thu 2026-06-04 anchor: wait_1 (+2d skipWeekends -> Mon Jun 8) + wait_2 (+3d -> Thu Jun 11) = 7 resolved days.
    const resolved = deriveWorkflowSchedule(graph, {
      startAt: new Date('2026-06-04T13:00:00.000Z'),
      publicationTimezone: 'America/New_York',
    });
    expect(resolved.offsetMode).toBe('resolved');
    expect(resolved.emails[1]).toMatchObject({
      offsetMode: 'resolved',
      offsetDays: 7,
      offsetHours: 168,
      hasCalendarRules: true,
    });
    expect(resolved.emails[1].scheduledAt?.toISOString()).toBe(
      '2026-06-11T13:00:00.000Z',
    );
  });

  it('computes topological ordinals and merged conditional metadata on converging paths in linear time', () => {
    // Converging diamond: c0 (yes -> shared, no -> other -> shared) -> end.
    // `other` precedes `shared` so ordinal(other)=1, ordinal(shared)=2; `shared` is unconditional.
    const mergedGraph: WorkflowGraph = {
      schemaVersion: 1,
      trigger: { type: 'SIGNUP' },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: 'c0',
      steps: [
        {
          id: 'c0',
          type: 'CHECK',
          rule: { type: 'PAID', planId: null },
          yes: 'shared',
          no: 'other',
        },
        { id: 'other', type: 'EMAIL', emailRevisionId: REV_1, next: 'shared' },
        { id: 'shared', type: 'EMAIL', emailRevisionId: REV_2, next: 'end' },
        { id: 'end', type: 'END' },
      ],
    };
    const merged = deriveWorkflowSchedule(mergedGraph);
    expect(
      merged.emails.map((e) => ({
        id: e.stepId,
        ordinal: e.ordinal,
        conditional: e.conditional,
        branchPath: e.branchPath,
      })),
    ).toEqual([
      {
        id: 'other',
        ordinal: 1,
        conditional: true,
        branchPath: [{ checkStepId: 'c0', branch: 'no' }],
      },
      {
        id: 'shared',
        ordinal: 2,
        conditional: false,
        branchPath: [],
      },
    ]);

    // 99 converging CHECK steps into 1 EMAIL (100 total steps): must run in O(V+E), never 2^99.
    const convergingSteps: WorkflowStep[] = [
      ...Array.from({ length: 99 }, (_, i) => ({
        id: `c${i}`,
        type: 'CHECK' as const,
        rule: { type: 'PAID' as const, planId: null },
        yes: i < 98 ? `c${i + 1}` : 'e1',
        no: i < 98 ? `c${i + 1}` : 'e1',
      })),
      { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
    ];
    const start = Date.now();
    const fast = deriveWorkflowSchedule({
      schemaVersion: 1,
      trigger: { type: 'SIGNUP' },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: 'c0',
      steps: convergingSteps,
    });
    expect(Date.now() - start).toBeLessThan(100);
    expect(fast.emailCount).toBe(1);
    expect(fast.emails[0]).toMatchObject({
      stepId: 'e1',
      ordinal: 1,
      conditional: false,
      ambiguousOffset: false,
    });

    // Graphs exceeding MAX_WORKFLOW_STEPS are rejected before traversal.
    expect(() =>
      deriveWorkflowSchedule({
        schemaVersion: 1,
        trigger: { type: 'SIGNUP' },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'c0',
        steps: [...convergingSteps, { id: 'extra', type: 'END' }],
      }),
    ).toThrow(RangeError);
  });

  it('keeps only common wait IDs on converged branches and compares resolved instants when anchored (2d vs 1+1d)', () => {
    // w0 (1d) -> c0 -> (yes: w_2d (2d) -> shared, no: w_1a (1d) -> w_1b (1d) -> shared)
    const graph: WorkflowGraph = {
      schemaVersion: 1,
      trigger: { type: 'SIGNUP' },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: 'w0',
      steps: [
        { id: 'w0', type: 'WAIT', amount: 1, unit: 'DAY', next: 'c0' },
        { id: 'c0', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: 'w_2d', no: 'w_1a' },
        { id: 'w_2d', type: 'WAIT', amount: 2, unit: 'DAY', next: 'shared' },
        { id: 'w_1a', type: 'WAIT', amount: 1, unit: 'DAY', next: 'w_1b' },
        { id: 'w_1b', type: 'WAIT', amount: 1, unit: 'DAY', next: 'shared' },
        { id: 'shared', type: 'EMAIL', emailRevisionId: REV_1, next: 'end' },
        { id: 'end', type: 'END' },
      ],
    };

    // Anchored: 1+2d and 1+1+1d resolve to the same instant, so NOT ambiguous; waits keeps only common `w0`.
    const anchored = deriveWorkflowSchedule(graph, {
      startAt: new Date('2026-06-01T13:00:00.000Z'),
      publicationTimezone: 'America/New_York',
    });
    expect(anchored.emails[0]).toMatchObject({
      stepId: 'shared',
      ambiguousOffset: false,
      offsetMode: 'resolved',
      offsetDays: 3,
      waits: ['w0'],
    });
    expect(anchored.emails[0].scheduledAt?.toISOString()).toBe('2026-06-04T13:00:00.000Z');

    // Equal-signature branch waits (w_a 2d vs w_b 2d) unanchored: nominal offset is 2d, waits keeps only common [].
    const symGraph: WorkflowGraph = {
      schemaVersion: 1,
      trigger: { type: 'SIGNUP' },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: 'c0',
      steps: [
        { id: 'c0', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: 'w_a', no: 'w_b' },
        { id: 'w_a', type: 'WAIT', amount: 2, unit: 'DAY', next: 'shared' },
        { id: 'w_b', type: 'WAIT', amount: 2, unit: 'DAY', next: 'shared' },
        { id: 'shared', type: 'EMAIL', emailRevisionId: REV_1, next: null },
      ],
    };
    const nominal = deriveWorkflowSchedule(symGraph);
    expect(nominal.emails[0]).toMatchObject({
      ambiguousOffset: false,
      offsetMode: 'nominal',
      offsetDays: 2,
      offsetHours: 48,
      waits: [],
    });
  });
});

describe('testSchedule', () => {
  const email = (id: string, next: string | null): WorkflowStep => ({ id, type: 'EMAIL', emailRevisionId: null, next });
  const graph = {
    first: 'a',
    steps: [
      email('a', 'wait'),
      { id: 'wait', type: 'WAIT', amount: 1, unit: 'DAY', localTime: '09:00', skipWeekends: true, next: 'check' },
      { id: 'check', type: 'CHECK', rule: { type: 'PAID' }, yes: 'long', no: 'c' },
      email('c', 'joined'),
      { id: 'long', type: 'WAIT', amount: 1, unit: 'WEEK', next: 'b' },
      email('b', 'joined'),
      email('joined', 'a'),
    ],
  } as unknown as WorkflowGraph;
  const friday = new Date('2026-05-08T12:00:00Z');
  const plan = (skipWaits: boolean) =>
    testSchedule(graph, friday, { skipWaits, publicationTimezone: 'Australia/Melbourne' }).map(({ stepId, dueAt }) => [stepId, dueAt.toISOString()]);

  it('has every email once, yes before no, with the waits of the first path to it', () => {
    const monday = '2026-05-10T23:00:00.000Z'; // 09:00 in Melbourne
    const weekLater = '2026-05-17T23:00:00.000Z';
    expect(plan(false)).toEqual([['a', friday.toISOString()], ['b', weekLater], ['joined', weekLater], ['c', monday]]);
  });

  it('has them all at once without waits', () => {
    expect(plan(true)).toEqual(['a', 'b', 'joined', 'c'].map((id) => [id, friday.toISOString()]));
  });
});
